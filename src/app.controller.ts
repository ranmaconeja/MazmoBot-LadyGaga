import { Body, Controller, Get, HttpException, Logger, NotFoundException, Post, Req, Res } from '@nestjs/common';
import { Request, Response } from 'express';
import { AnyDict, RoomMessage, SadesReceivedTransaction } from './types';
import { CommandService } from './services/command.service';
import { BotService } from './services/bot.service';
import { WelcomeService } from './modules/welcome/welcome.service';
import { AutofrasesService } from './modules/autofrases/autofrases.service';
import { YoutubeService } from './modules/youtube/youtube.service';
import { MessagesService } from './services/messages.service';
import { ExpulsionGifService } from './services/expulsion-gif.service';
import { RandomMentionService } from './services/random-mention.service';
import { HangmanService } from './services/hangman.service';
import { PointsService } from './services/points.service';
import { stripHtml } from './util/sanitize';
import { BanStatsRepository } from './database/ban-stats.repository';
import { ModeratorsService } from './services/moderators.service';
import { formatPejelagartos } from './util/pejelagartos';
import { collectIdFields, describeIdFields, findBannedUserId, findBannerId } from './util/ban-payload';

@Controller()
export class AppController {
    private readonly logger = new Logger('IncomingMessage');

    constructor(
        private readonly botService: BotService,
        private commandService: CommandService,
        private welcomeService: WelcomeService,
        private autofrasesService: AutofrasesService,
        private youtubeService: YoutubeService,
        private messagesService: MessagesService,
        private expulsionGifService: ExpulsionGifService,
        private randomMentionService: RandomMentionService,
        private hangmanService: HangmanService,
        private pointsService: PointsService,
        private banStatsRepository: BanStatsRepository,
        private moderatorsService: ModeratorsService,
    ) {
    }

    /**
     * Endpoint ejecutado al recibir mensaje de la sala, incluye la lógica necesaria para ejecutar los
     * commandHandlers registrados en el constructor.
     *
     * ⚠️ 05/08/2026: la migración de bot a cuenta de Organización cambió la
     * forma del payload que manda Mazmo (con el esquema viejo era
     * body.message.payload.rawContent, etc. — eso ya no funciona, tira
     * "Cannot read properties of undefined"). Todavía no se confirmó la
     * forma nueva, así que esto extrae de forma defensiva probando varias
     * rutas posibles, y loguea el body crudo completo para poder ajustar con
     * datos reales en vez de seguir adivinando. Mientras no se confirme,
     * si no se puede extraer algo esencial, no crashea: loguea un warning y
     * corta ahí, en vez de tirar abajo el mensaje entero (y de paso todos los
     * comandos, que dependían de este mismo endpoint para todo).
     *
     * ✅ 05/08/2026, forma real CONFIRMADA con un payload de producción:
     * { event: "channel.message", payload: { channelId, message: { channel,
     * author, payload: { rawContent, userMentions, ... }, authorId, ... } } }
     * Ya no viaja ningún campo "key" — la autenticación ahora es con
     * MAZMO_ORG_TOKEN fijo (ver bot.service.ts), no con una key por mensaje.
     *
     * ⚠️ El objeto "channel" acá YA NO trae "participants" (este canal tiene
     * 7133 participantes — mandarlos completos en cada mensaje sería
     * altísimo volumen). Esto rompe RandomMentionService (la función de
     * "quien"), que dependía de ese campo — hasta que se resuelva de otra
     * forma, "quien" no va a poder mencionar a nadie al azar.
     */
    @Post('message')
    async onRoomMessage(@Body() body: AnyDict, @Req() req: Request, @Res() res: Response) {
        this.logger.debug(`onRoomMessage: body crudo recibido: ${JSON.stringify(body)}`);

        const messageBody = body?.payload?.message;
        const rawContentRaw = messageBody?.payload?.rawContent;
        const channelId = body?.payload?.channelId ?? messageBody?.channel?.id;
        const authorId = messageBody?.author?.id ?? messageBody?.authorId;
        // ya no existe una "key" por mensaje — se deja vacía, bot.service.ts
        // ignora este parámetro y autentica con MAZMO_ORG_TOKEN en su lugar
        const replyKey = '';

        if (!rawContentRaw || !channelId || !authorId) {
            this.logger.warn(`onRoomMessage: no se pudo extraer todo lo necesario del payload (rawContent=${!!rawContentRaw}, channelId=${channelId}, authorId=${authorId}) — revisar el log "body crudo recibido" de arriba`);
            res.status(200).send('OK');
            return;
        }

        const rawContent = stripHtml(rawContentRaw);
        this.logger.log(`Mensaje recibido: "${rawContent}" (autor id: ${authorId}, canal: ${channelId})`);

        // ⚠️ 08/08/2026: ahora que el bot es una cuenta de Organización real
        // (participante del canal, no un "bot" externo como antes), Mazmo
        // manda este mismo webhook también por los mensajes que publica el
        // propio bot — sin este chequeo, !musica (y cualquier otra respuesta
        // que contenga un link de YouTube) se "leía a sí misma" y volvía a
        // publicar la miniatura del video una segunda vez.
        //
        // Se compara authorId contra MAZMO_ORG_ID (confirmado con datos
        // reales: viene en subscribedOrgs del payload del canal) — si no
        // está configurada esa variable, se usa author.type !== 'USER' como
        // respaldo (no confirmado con un mensaje real del bot todavía, por
        // las dudas se loguea para poder ajustar si hace falta).
        const authorType = messageBody?.author?.type;
        const esMensajePropio = (process.env.MAZMO_ORG_ID && String(authorId) === String(process.env.MAZMO_ORG_ID))
            || (authorType && authorType !== 'USER');

        if (esMensajePropio) {
            this.logger.debug(`onRoomMessage: mensaje del propio bot (authorId=${authorId}, author.type=${authorType}), se ignora para no auto-responderse`);
            res.status(200).send('OK');
            return;
        }

        // reconstruye el body en la forma vieja que ya esperan CommandService y
        // los ~20 comandos (RoomMessage) — messageBody ya trae casi exactamente
        // esa forma (channel, author, payload.rawContent, etc.), así que no
        // hace falta tocar cada comando por separado
        (req as any).body = {
            key: replyKey,
            message: messageBody,
        };
        const normalizedBody = (req as any).body;

        if (! await this.commandService.handle(rawContent, req, res)) {
            // no se ha encontrado coincidencia para un comando registrado

            // chequeamos si el mensaje dispara alguna autofrase por palabra clave
            const autoResponse = this.autofrasesService.checkMessage(rawContent);
            if (autoResponse) {
                await this.botService.sendReply(replyKey, channelId, autoResponse);
            }

            // si el mensaje contiene la palabra "quien" (sola, no "quienes" ni
            // "aquien"), mencionamos a un participante al azar del canal
            if (/\bquien\b/i.test(rawContent)) {
                const username = await this.randomMentionService.pickRandomParticipant(normalizedBody);
                if (username) {
                    const text = this.messagesService.get('QUIEN_RESPUESTA', { USERNAME: username });
                    await this.botService.sendReply(replyKey, channelId, text);
                }
            }

            // si hay una partida de !suspension activa en este canal, chequeamos
            // dos cosas con el mismo mensaje: si es una sola letra (intento
            // normal, con penalidad si falla), o si el mensaje entero coincide
            // con la palabra secreta (gana directo, sin pedir ningún comando
            // aparte — y si NO coincide, no hacemos nada, ni penaliza ni
            // manda ningún mensaje, para no interferir con la charla normal)
            const game = await this.hangmanService.getActiveGame(channelId);
            if (game) {
                const soloUnaLetra = /^[a-zA-ZñÑáéíóúÁÉÍÓÚ]$/.test(rawContent.trim());

                if (soloUnaLetra) {
                    const result = await this.hangmanService.guessLetter(game, rawContent.trim());

                    if (!result.alreadyGuessed) {
                        if (result.won) {
                            await this.pointsService.addPointsManually(authorId, 10);
                            const text = this.messagesService.get('AHORCADO_GANADO', {
                                DIBUJO: this.hangmanService.drawHangman(result.game.wrongCount),
                                PALABRA: result.game.word,
                                PUNTOS: '10',
                            });
                            await this.botService.sendReply(replyKey, channelId, text);
                        } else if (result.lost) {
                            const text = this.messagesService.get('AHORCADO_PERDIDO', {
                                DIBUJO: this.hangmanService.drawHangman(result.game.wrongCount),
                                PALABRA: result.game.word,
                            });
                            await this.botService.sendReply(replyKey, channelId, text);
                        } else {
                            const text = this.messagesService.get(result.correct ? 'AHORCADO_LETRA_CORRECTA' : 'AHORCADO_LETRA_INCORRECTA', {
                                PALABRA: this.hangmanService.maskWord(result.game),
                                RESTANTES: String(this.hangmanService.getMaxWrong() - result.game.wrongCount),
                            });
                            await this.botService.sendReply(replyKey, channelId, text);
                        }
                    }
                } else if (this.hangmanService.isWordMatch(game, rawContent.trim())) {
                    const wonGame = await this.hangmanService.winByWord(game);
                    await this.pointsService.addPointsManually(authorId, 10);
                    const text = this.messagesService.get('AHORCADO_GANADO', {
                        DIBUJO: this.hangmanService.drawHangman(wonGame.wrongCount),
                        PALABRA: wonGame.word,
                        PUNTOS: '10',
                    });
                    await this.botService.sendReply(replyKey, channelId, text);
                }
            }
        }

        // independientemente de si era un comando o no, si el mensaje trae un link de YouTube
        // publicamos el título, descripción y miniatura del video
        const videoId = this.youtubeService.extractVideoId(rawContent);
        if (videoId) {
            const videoInfo = await this.youtubeService.getVideoInfo(videoId);
            if (videoInfo) {
                const text = this.messagesService.get('YOUTUBE_INFO', {
                    TITLE: videoInfo.title,
                    DESCRIPTION: videoInfo.description,
                    THUMBNAIL_URL: videoInfo.thumbnailUrl,
                });
                await this.botService.sendReply(replyKey, channelId, text);
            }
        } else {
            // sin video individual: puede ser un link de playlist pura
            // (youtube.com/playlist?list=...)
            const playlistId = this.youtubeService.extractPlaylistId(rawContent);
            if (playlistId) {
                const playlistInfo = await this.youtubeService.getPlaylistInfo(playlistId);
                if (playlistInfo) {
                    const text = this.messagesService.get('YOUTUBE_PLAYLIST_INFO', {
                        TITLE: playlistInfo.title,
                        DESCRIPTION: playlistInfo.description,
                        THUMBNAIL_URL: playlistInfo.thumbnailUrl,
                        CANAL: playlistInfo.channelTitle,
                        CANTIDAD: String(playlistInfo.itemCount),
                    });
                    await this.botService.sendReply(replyKey, channelId, text);
                }
            }
        }

        res.status(200).send('OK')
    }


    /**
     *  Endpoint ejecutado al recibir una transferencia de sades entrante.
     *  No menciona al usuario por username (evita depender de getUserData, que
     *  puede devolver null si la API de Mazmo falla justo en ese momento).
     */
    @Post('sades_received')
    async onSadesReceived(@Body() body: SadesReceivedTransaction, @Req() req: Request, @Res() res: Response) {
        await this.botService.sendReply(body.transaction.data.replyKey, body.transaction.data.channelId, `Gracias por tu infinita generosidad!`);
        res.status(200).send('OK')
    }


    /**
     *  Endpoint ejecutado al ingresar un nuevo usuario en la sala (evento channel.join).
     *
     *  22/09/2026: seguía leyendo el formato viejo de bots (body.key,
     *  body.message.channel.id, body.message.author.id), que con la cuenta de
     *  Organización llega undefined — por eso la bienvenida no le llegaba a nadie.
     *  Mismo arreglo que /message y /new_ban: extracción defensiva probando
     *  varias rutas.
     *
     *  ⚠️ La forma real de channel.join todavía NO se confirmó con un payload
     *  de producción. Revisar el log "onUserEnter: body crudo recibido" la
     *  primera vez que entre alguien y ajustar las rutas si hace falta.
     */
    @Post('user_enter')
    async onUserEnter(@Body() body: AnyDict, @Req() req: Request, @Res() res: Response) {
        this.logger.log(`onUserEnter: body crudo recibido: ${JSON.stringify(body)}`);

        try {
            const channelId = body?.payload?.channelId
                ?? body?.payload?.channel?.id
                ?? body?.payload?.message?.channel?.id
                ?? body?.message?.channel?.id
                ?? body?.channel?.id
                ?? body?.channelId;

            const userId = body?.payload?.userId
                ?? body?.payload?.user?.id
                ?? body?.payload?.participant?.userId
                ?? body?.payload?.participant?.user?.id
                ?? body?.payload?.message?.author?.id
                ?? body?.message?.author?.id
                ?? body?.user?.id
                ?? body?.userId;

            if (!channelId || !userId) {
                this.logger.warn(`onUserEnter: no se pudo extraer todo lo necesario (channelId=${channelId}, userId=${userId}) — revisar el log "body crudo recibido" de arriba`);
                res.status(200).send('OK');
                return;
            }

            // si el que "entra" es la propia organización, no le damos la bienvenida
            if (process.env.MAZMO_ORG_ID && String(userId) === String(process.env.MAZMO_ORG_ID)) {
                this.logger.debug(`onUserEnter: el que entra es la propia organización (${userId}), se ignora`);
                res.status(200).send('OK');
                return;
            }

            this.logger.log(`onUserEnter: enviando bienvenida a usuario ${userId} en canal ${channelId}`);
            // si el payload ya trae el username, se ahorra una consulta a la API
            const username = body?.payload?.user?.username
                ?? body?.payload?.participant?.user?.username
                ?? body?.user?.username;
            await this.welcomeService.welcomeUser(channelId, userId, true, username);
        } catch (e) {
            this.logger.error('onUserEnter: error inesperado al enviar la bienvenida: ' + e.message);
        }

        res.status(200).send('OK')
    }

    /**
     *  Endpoint ejecutado al salir un usuario de la sala
     */
    @Post('user_leave')
    async onUserLeave(@Body() body: RoomMessage, @Req() req: Request, @Res() res: Response) {
        res.status(200).send('OK')
    }

    /**
     * Busca entre el owner y los mods (config/moderadores.txt) al que tenga
     * ese nombre visible o username. Son pocos, así que se consultan todos.
     */
    private async findModByName(name: string): Promise<string | undefined> {
        const wanted = this.normalizeName(name);
        if (!wanted) {
            return undefined;
        }
        const ids = Array.from(new Set([process.env.OWNER_ID, ...this.moderatorsService.getModeratorIds()].filter(Boolean)));
        const users = await Promise.all(ids.map(id => this.botService.getUserData(Number(id)).catch(() => null)));
        const found = users.find(u => u && (this.normalizeName(u.displayname) === wanted || this.normalizeName(u.username) === wanted));
        return found ? String(found.id) : undefined;
    }

    private normalizeName(name: string): string {
        return String(name ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
    }

    /**
     *  Endpoint ejecutado al banear un usuario en la sala.
     *
     *  ⚠️ La forma exacta de ESTE evento puntual (channel.ban) todavía no se
     *  confirmó con un payload real — se prioriza la misma forma que ya se
     *  confirmó para channel.message (body.payload.channelId), con
     *  fallbacks por si acá viene distinto. Revisar el log "body crudo
     *  recibido" de abajo si no postea el GIF.
     */
    @Post('new_ban')
    async onNewBan(@Body() body: AnyDict, @Req() req: Request, @Res() res: Response) {
        // 07/11/2026: pasado de debug a log para confirmar la forma real de
        // channel.ban (de dónde sale el mod que baneó) con el primer ban real
        this.logger.log(`onNewBan: body crudo recibido: ${JSON.stringify(body)}`);

        try {
            const p = body?.payload ?? {};
            const channelId = p.channelId
                ?? p.message?.channel?.id
                ?? p.channel?.id
                ?? body?.message?.channel?.id
                ?? body?.channel?.id
                ?? body?.channelId;

            if (!channelId) {
                this.logger.warn(`onNewBan: no se pudo extraer channelId del payload, no se publica el GIF`);
                res.status(200).send('OK');
                return;
            }

            // 07/11/2026: channel.ban trae payload.message (el cartel "X ha sido
            // expulsado por Y") con forma todavía no confirmada del todo, así que
            // se recorren TODOS los campos de ID del payload (ver util/ban-payload.ts)
            // y se loguean en una sola línea legible para poder confirmarla.
            const idFields = collectIdFields(p);
            this.logger.log(`onNewBan: IDs encontrados → ${describeIdFields(idFields)}`);
            this.logger.log(`onNewBan: tipo de mensaje="${p.message?.type}", contenido="${String(p.message?.payload?.rawContent ?? p.message?.payload?.content ?? '').slice(0, 150)}"`);

            const orgId = process.env.MAZMO_ORG_ID;

            // usuario expulsado
            const bannedUserId: string | undefined = (p.bannedUserId ?? p.ban?.bannedUserId ?? p.bannedUser?.id)?.toString()
                ?? findBannedUserId(idFields, orgId);

            // mod que expulsó
            let bannerId: string | undefined = (p.bannedById ?? p.bannedBy?.id ?? p.ban?.bannedById)?.toString()
                ?? findBannerId(idFields, bannedUserId, orgId);

            this.logger.log(`onNewBan: expulsado=${bannedUserId ?? '?'}, baneado por=${bannerId ?? '?'}`);

            // reintento del mismo webhook (Mazmo reenvía si tardamos): no repetir GIF ni sumar
            if (bannedUserId !== undefined && bannedUserId !== null) {
                const isNew = await this.banStatsRepository.markProcessed(String(bannedUserId));
                if (!isNew) {
                    this.logger.log(`onNewBan: ban de ${bannedUserId} ya procesado hace instantes, se ignora el reintento`);
                    res.status(200).send('OK');
                    return;
                }
            }

            // si lo hizo la organización (o no vino el dato), es un !ban: buscar quién lo pidió
            // si "el que baneó" coincide con el baneado, la ruta adivinada era otra cosa
            if (bannerId && bannedUserId && String(bannerId) === String(bannedUserId)) {
                bannerId = undefined;
            }
            if ((!bannerId || (orgId && String(bannerId) === String(orgId))) && bannedUserId) {
                bannerId = (await this.banStatsRepository.takePending(String(bannedUserId))) ?? undefined;
            }
            // si el ID del expulsado no coincidió con lo anotado por !ban (forma del
            // webhook todavía no confirmada), se usa el !ban más reciente (últimos 2 min)
            if (!bannerId || (orgId && String(bannerId) === String(orgId))) {
                const latest = await this.banStatsRepository.takeLatestPending();
                if (latest) {
                    this.logger.log(`onNewBan: se usa el !ban más reciente: ${latest.modId} pidió banear a ${latest.bannedUserId}`);
                    bannerId = latest.modId;
                }
            }

            // último recurso: el cartel dice "X ha sido expulsado por <nombre>";
            // se compara ese nombre con el de cada mod/owner
            if (!bannerId) {
                const content = stripHtml(String(p.message?.payload?.rawContent ?? p.message?.payload?.content ?? ''));
                const match = content.match(/expulsad[oa]\s+por\s+(.+?)\s*$/i);
                if (match) {
                    bannerId = await this.findModByName(match[1]);
                    this.logger.log(`onNewBan: nombre en el cartel "${match[1]}" → mod ${bannerId ?? 'no encontrado'}`);
                }
            }

            const gif = this.expulsionGifService.getRandomGif();
            if (!gif) {
                this.logger.warn('onNewBan: no hay GIFs configurados en config/gifs-expulsion.json');
                res.status(200).send('OK');
                return;
            }

            let text: string;
            if (bannerId) {
                let username: string | null = null;
                try {
                    const mod = await this.botService.getUserData(Number(bannerId));
                    username = mod?.username ?? null;
                } catch (e) {
                    this.logger.warn(`onNewBan: no se pudo obtener el username del mod ${bannerId}: ${e.message}`);
                }
                const total = await this.banStatsRepository.increment(String(bannerId), username);
                this.logger.log(`onNewBan: ban de ${bannedUserId} atribuido a ${username ?? bannerId}, total ${total}`);
                text = this.messagesService.get('EXPULSION_GIF_CONTADOR', {
                    GIF_URL: gif.url,
                    TEXTO: gif.texto,
                    USERNAME: username ?? String(bannerId),
                    PEJELAGARTOS: formatPejelagartos(total),
                });
            } else {
                this.logger.warn('onNewBan: no se pudo saber qué mod baneó, se publica el GIF sin contador — revisar el log "body crudo recibido"');
                text = this.messagesService.get('EXPULSION_GIF', { GIF_URL: gif.url, TEXTO: gif.texto });
            }

            // replyKey vacío: ya no se usa para autenticar (ver bot.service.ts, MAZMO_ORG_TOKEN)
            await this.botService.sendReply('', channelId, text);
        } catch (e) {
            this.logger.error('onNewBan: error inesperado al procesar el ban: ' + e.message);
        }

        res.status(200).send('OK')
    }

    /**
     *  Endpoint para el evento channel.unban (cuenta de Organización) — se
     *  dispara cuando se le saca el baneo a alguien. Sin lógica todavía,
     *  gancho vacío listo para cuando haga falta (mismo patrón que los
     *  demás stubs de este controller).
     */
    @Post('new_unban')
    async onNewUnban(@Body() body: AnyDict, @Req() req: Request, @Res() res: Response) {
        res.status(200).send('OK')
    }

    /**
     *  Endpoint ejecutado al actualizar la información del canal (se dispara cuando se remueve un baneo)
     */
    @Post('channel_updated')
    async onChannelUpdated(@Body() body: RoomMessage, @Req() req: Request, @Res() res: Response) {
        res.status(200).send('OK')
    }

    /**
     *  Endpoint ejecutado al editar un mensaje
     *  Nota: at the time of this writing este evento no es disparado por el backend de mazmo
     */
    @Post('message_updated')
    async onMessageUpdated(@Body() body: AnyDict, @Req() req: Request, @Res() res: Response) {
        // @TODO: to implement
        res.status(200).send('OK')
    }

    /**
     *  Endpoint ejecutado al agregar una reacción
     *  Nota: at the time of this writing este evento no es disparado por el backend de mazmo
     */
    @Post('reaction_added')
    async onReactionAdded(@Body() body: AnyDict, @Req() req: Request, @Res() res: Response) {
        // @TODO: to implement
        res.status(200).send('OK')
    }

    /**
     *  Endpoint ejecutado al quitar una reacción
     *  Nota: at the time of this writing este evento no es disparado por el backend de mazmo
     */
    @Post('reaction_removed')
    async onReactionRemoved(@Body() body: AnyDict, @Req() req: Request, @Res() res: Response) {
        // @TODO: to implement
        res.status(200).send('OK')
    }


    /**
     * Ruta por defecto
     */
    @Post('*')
    defaultRoute(@Body() body: any, @Req() req: Request, @Res() res: Response) {
        throw new NotFoundException()
    }
}
