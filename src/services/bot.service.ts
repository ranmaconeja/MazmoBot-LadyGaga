import { HttpService, Injectable, Logger } from '@nestjs/common';
import { AxiosRequestConfig } from 'axios';
import { AnyDict, RoomReplyMessage, SadesAsk, UserData, UserNotify } from '../types';
import { MediaService } from './media.service';

/**
 * URL base de la API de Mazmo.
 *
 * 28/10/2026: prod.mazmoapi.net (152.53.165.41) dejó de responder desde Vercel
 * (connect ETIMEDOUT en todos los envíos). Revisando el tráfico real de
 * mazmo.net, la web ahora manda los mensajes a api.mazmo.net (detrás de
 * Cloudflare) con 200 OK, así que se pasó a ese dominio.
 *
 * Se puede pisar con la variable de entorno MAZMO_API_BASE (sin barra final)
 * si Mazmo vuelve a mudarse — así no hace falta tocar código, solo la variable
 * en Vercel + redeploy.
 */
const MAZMO_API_BASE = (process.env.MAZMO_API_BASE || 'https://api.mazmo.net').replace(/\/+$/, '');

@Injectable()
export class BotService {
    private readonly logger = new Logger('OutgoingRequest');

    constructor(
        private httpService: HttpService,
        private readonly mediaService: MediaService,
    ) {}

    /**
     * Headers de autenticación para las llamadas salientes a la API de Mazmo.
     * Migrado el 05/08/2026 del viejo esquema de bots (Bot-Key distinto por
     * canal, sacado de cada mensaje entrante) al nuevo de cuentas de
     * Organización: un solo token fijo (MAZMO_ORG_TOKEN), igual para
     * cualquier canal, que no expira por canal y se puede revocar entero
     * desde los ajustes de la organización en Mazmo.
     *
     * El parámetro `replyKey` que reciben sendReply/notifyUser/banUser/etc.
     * quedó sin uso real (era la key vieja) — se dejó en las firmas de todas
     * formas para no tener que tocar los ~20 comandos que ya lo pasan como
     * primer argumento; es un parámetro vestigial hoy, no rompe nada dejarlo.
     */
    private authHeaders(): Record<string, string> {
        return {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${process.env.MAZMO_ORG_TOKEN}`,
        };
    }

    /**
     * Envía un mensaje a un canal.
     * @param string replyKey Vestigial, ver authHeaders() — ya no se usa para autenticar.
     * @param string channelId
     * @param string replyPayload Especificar en rawContent el mensaje a enviar a la sala, otras propiedades son opcionales y dependen del tipo de mensaje a enviar
     */
    private async sendMessageToChannel(replyKey: string, channelId: string, replyPayload: RoomReplyMessage) {
        // 23/12/2026: si el texto trae imágenes en markdown ![alt](url), Mazmo
        // ya no las muestra: se pasa el mensaje a HTML con <img> (ver media.service.ts)
        replyPayload = await this.convertImagesToHtml(replyPayload);
        const postbackUrl = `${MAZMO_API_BASE}/chat/channels/${channelId}/messages`
        const config: AxiosRequestConfig = {
            method: 'POST',
            headers: this.authHeaders(),
        }
        await this.httpService.post(postbackUrl, replyPayload, config).toPromise()
            .then(() => {
                this.logger.log(`Mensaje enviado OK al canal ${channelId}`);
            })
            .catch(e => {
                // log temporal de diagnóstico: la llamada a Mazmo para enviar la respuesta está fallando en silencio,
                // acá mostramos el status y el body del error (sin loggear la key completa) para saber por qué
                this.logger.error(`FALLÓ el envío al canal ${channelId}: status ${e?.response?.status}, body: ${JSON.stringify(e?.response?.data)}, mensaje: ${e?.message}`);
            })
    }

    /**
     * Convierte un mensaje con imágenes markdown al formato que usa la web de
     * Mazmo: contentType "html", cada línea de texto en <p> (con **negrita**)
     * y cada imagen como <img> importada al CDN de Mazmo.
     */
    private async convertImagesToHtml(payload: RoomReplyMessage): Promise<RoomReplyMessage> {
        const raw = payload?.rawContent;
        const imageRegex = /!\[[^\]]*\]\(([^)\s]+)\)/g;
        if (typeof raw !== 'string' || !imageRegex.test(raw)) {
            return payload;
        }

        // 23/12/2026: en HTML Mazmo no convierte solo los links en hipervínculos
        // (el link de !musica salía como texto plano): se arman los <a> a mano,
        // tanto para URLs sueltas como para [texto](url) de markdown
        const escape = (text: string) => text
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
            .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s<]+)/g, (match, label, mdUrl, bareUrl) => {
                const href = (mdUrl ?? bareUrl).replace(/"/g, '&quot;');
                return `<a href="${href}" target="_blank" rel="noopener noreferrer">${label ?? bareUrl}</a>`;
            });

        const parts: string[] = [];
        for (const line of raw.split('\n')) {
            const match = line.match(/^\s*!\[[^\]]*\]\(([^)\s]+)\)\s*$/);
            if (match) {
                const image = await this.mediaService.prepare(match[1]);
                parts.push(this.mediaService.toHtml(image));
            } else if (line.trim()) {
                parts.push(`<p>${escape(line)}</p>`);
            }
        }

        const html = parts.join('');
        return { ...payload, rawContent: html, content: html, contentType: 'html' };
    }

    /**
     * Banea a un usuario de un canal.
     * Endpoint confirmado el 01/08/2026 inspeccionando el tráfico real de mazmo.net:
     * POST /chat/channels/{channelId}/bans, body: { bannedUserId: <number> }.
     * Ahora autenticado con el token de la Organización — al ser una cuenta
     * real que se une al canal como participante (a diferencia de los bots
     * viejos), es más probable que sí se le pueda dar rol de moderador y esto
     * funcione de verdad. Igual devuelve false y loguea el detalle si Mazmo
     * lo rechaza, por si todavía hace falta ese permiso aparte.
     */
    async banUser(replyKey: string, channelId: string, bannedUserId: number, reason?: string): Promise<boolean> {
        const url = `${MAZMO_API_BASE}/chat/channels/${channelId}/bans`
        const config: AxiosRequestConfig = {
            method: 'POST',
            headers: this.authHeaders(),
        }
        const payload: AnyDict = { bannedUserId }
        if (reason) {
            payload.reason = reason
        }

        return this.httpService.post(url, payload, config).toPromise()
            .then(() => {
                this.logger.log(`Usuario ${bannedUserId} baneado OK en el canal ${channelId}`);
                return true;
            })
            .catch(e => {
                this.logger.error(`FALLÓ el baneo del usuario ${bannedUserId} en el canal ${channelId}: status ${e?.response?.status}, body: ${JSON.stringify(e?.response?.data)}, mensaje: ${e?.message}`);
                return false;
            })
    }


    /**
     * Devuelve los datos de un usuario por su ID numérico.
     */
    async getUserData(userId: number): Promise<UserData> {
        // 03/12/2026: /users/{id} ya no acepta IDs numéricos en api.mazmo.net
        // (solo usernames). Se usa GET /users?ids=..., que es lo que hace la web
        // de Mazmo para resolver los autores del chat (confirmado con DevTools).
        // /users?ids= puede traer menos campos que el perfil completo (lo usan
        // !perfil, !lazo, !horoscopo...), así que con el username se pide el
        // perfil completo; si eso falla, se devuelve lo básico.
        const users = await this.getUsersByIds([userId]);
        const basic = users.get(String(userId)) ?? null;
        if (!basic?.username) {
            return basic;
        }
        const full = await this.fetchUser(basic.username);
        return full ?? basic;
    }

    /**
     * Resuelve varios IDs en una sola consulta: GET /users?ids=1,2,3
     * (endpoint confirmado el 03/12/2026 inspeccionando mazmo.net).
     * Devuelve un Map ID → usuario; los que no vengan quedan afuera.
     */
    async getUsersByIds(userIds: Array<number | string>): Promise<Map<string, UserData>> {
        const result = new Map<string, UserData>();
        const ids = Array.from(new Set(userIds.map(id => String(id)).filter(id => /^\d+$/.test(id))));
        if (!ids.length) {
            return result;
        }

        const url = `${MAZMO_API_BASE}/users?ids=${encodeURIComponent(ids.join(','))}`;
        const res = await this.httpService.get(url, { headers: this.authHeaders(), timeout: 8000 }).toPromise().catch(e => {
            this.logger.error(`FALLÓ getUsersByIds(${ids.join(',')}): status ${e?.response?.status}, body: ${String(JSON.stringify(e?.response?.data)).slice(0, 300)}, mensaje: ${e?.message}`);
            return null;
        });

        // la forma de la respuesta no está confirmada: se acepta un array, un
        // objeto envuelto ({ data: [...] } / { users: [...] }) o un objeto por ID
        const data: any = res?.data;
        const containers = [data, data?.data, data?.users, data?.data?.users];
        const candidates: any[] = [];
        for (const container of containers) {
            if (Array.isArray(container)) {
                candidates.push(...container);
            } else if (container && typeof container === 'object') {
                candidates.push(container, ...Object.values(container));
            }
        }
        for (const user of candidates) {
            if (user && typeof user === 'object' && user.id !== undefined && (user.username || user.displayname) && ids.includes(String(user.id))) {
                result.set(String(user.id), user as UserData);
            }
        }

        if (result.size < ids.length) {
            this.logger.warn(`getUsersByIds: pedidos ${ids.length}, resueltos ${result.size}. Respuesta (status ${res?.status}): ${String(JSON.stringify(data)).slice(0, 300)}`);
        }
        return result;
    }

    /**
     * Busca un usuario por su username (sin el @).
     */
    async getUserDataByUsername(username: string): Promise<UserData> {
        const cleanUsername = username.replace('@', '').trim()
        return this.fetchUser(cleanUsername);
    }

    /**
     * Endpoint confirmado el 12/07/2026 inspeccionando el tráfico real de mazmo.net:
     * GET /users/{username_o_id}?relationships=true&subscriptions=true&view=true
     * Acepta tanto un username como un ID numérico en el mismo path, y devuelve el
     * objeto de usuario directo (no envuelto por ID como se asumía antes).
     * Es una consulta pública, no lleva autenticación.
     */
    private async fetchUser(identifier: string | number): Promise<UserData> {
        // encodeURIComponent evita que un identificador con caracteres como /, ?, & o espacios
        // rompa la URL o inyecte parámetros de query propios en la llamada a la API de Mazmo
        const url = `${MAZMO_API_BASE}/users/${encodeURIComponent(String(identifier))}?relationships=true&subscriptions=true&view=true`
        // 03/12/2026: desde el cambio a api.mazmo.net (28/10) los perfiles dejaron
        // de resolverse (!staff y !banranking mostraban IDs). Se manda también el
        // Bearer de la organización (Cloudflare/el backend nuevo puede exigirlo)
        // y se acepta la respuesta envuelta de varias formas.
        const res = await this.httpService.get(url, { headers: this.authHeaders(), timeout: 8000 }).toPromise().catch(e => {
            this.logger.error(`FALLÓ fetchUser("${identifier}"): status ${e?.response?.status}, body: ${String(JSON.stringify(e?.response?.data)).slice(0, 300)}, mensaje: ${e?.message}, url: ${url}`);
            return null
        })

        const data: any = res?.data;
        const user = [data, data?.data, data?.user, data?.data?.user, data?.[String(identifier)]]
            .find(candidate => candidate && typeof candidate === 'object' && candidate.id && (candidate.username || candidate.displayname));

        if (!user) {
            this.logger.warn(`fetchUser("${identifier}"): respuesta sin datos válidos (status ${res?.status}), url: ${url}, body: ${String(JSON.stringify(data)).slice(0, 300)}`);
            return null
        }

        return user as UserData
    }

    /**
     * Devuelve el balance de sades de la organización.
     * Antes usaba ?botSecret=... como query param; ahora Bearer, igual que
     * el resto — no confirmado de forma directa para este endpoint puntual
     * (el anuncio de Mazmo no lo menciona explícitamente), es una inferencia
     * razonable dado que todo lo demás migró a este esquema.
     */
    async getBalance(): Promise<number> {
        const config: AxiosRequestConfig = {
            headers: this.authHeaders(),
        }
        const { data: { balance } } = await this.httpService.get(`${MAZMO_API_BASE}/bank/boxes/balance`, config).toPromise().catch(e => { return { data: {balance: 0} } })
        return balance ?? 0
    }

    /**
     * Envía una notificación a un canal para un usuario específico.
     * Solo el usuario destinatario podrá ver el mensaje (confirmado en
     * producción el 15/07/2026: Mazmo lo muestra con la etiqueta "Sólo vos
     * podés ver este mensaje", visible solo para el destinatario).
     * @param replyKey Vestigial, ver authHeaders() — ya no se usa para autenticar.
     * @param channelId
     * @param toUserId
     * @param rawContent Mensaje a enviar a la sala, acepta el mismo markdown que la UI del chat
     */
    async notifyUser(replyKey: string, channelId: string, toUserId: number, rawContent: string) {
        const notification: UserNotify = {
            type: 'NOTICE',
            toUserId: toUserId,
            rawContent
        }

        await this.sendMessageToChannel(replyKey, channelId, notification)
    }

    /**
     * Envía un pedido de transferencia de sades a un canal.
     * @param replyKey Vestigial, ver authHeaders() — ya no se usa para autenticar.
     * @param channelId
     * @param rawContent Mensaje a enviar a la sala, acepta el mismo markdown que la UI del chat
     * @param amount Cantidad de sades a pedir
     * @param fixed N/A
     * @param transferData Información que será enviada por mazmo al recibir sades
     */
    async requestSades(replyKey: string, channelId: string, rawContent: string, amount: number, fixed: boolean, transferData?: AnyDict) {
        const replyPayload: SadesAsk = {
            rawContent,
            sadesAsk: {
                amount,
                fixed,
            }
        }
        if (transferData) {
            replyPayload.sadesAsk.transferData = transferData
        }

        await this.sendMessageToChannel(replyKey, channelId, replyPayload)
    }

    async transferSadesToUser(toUserId: number, concept: string, amount: number) {
        const config: AxiosRequestConfig = {
            headers: this.authHeaders(),
        }
        const payload = {
            to: { type: 'USER', id: toUserId },
            concept,
            amount,
            data: {},
        }
        await this.httpService.post(`${MAZMO_API_BASE}/bank/transactions`, payload, config).toPromise().catch(e => true)
    }

    /**
     * Envía un mensaje a un canal.
     * @param string replyKey Vestigial, ver authHeaders() — ya no se usa para autenticar.
     * @param string channelId
     * @param string replyPayload Mensaje a enviar a la sala, acepta el mismo markdown que la UI del chat
     */
    async sendReply(replyKey: string, channelId: string, replyMessage: string) {
        await this.sendMessageToChannel(replyKey, channelId, { rawContent: replyMessage })
    }

    /**
     * Devuelve un objeto con el channelId y el replyKey para ser utilizado por defecto en el transferData de los pedidos de sades
     * @param replyKey
     * @param channelId
     * @param extraPayload Opcional. Objeto con propiedades extras a ser añadidas al objecto devuelto
     */
    getTransferData(replyKey: string, channelId: string, extraPayload?: AnyDict): AnyDict {
        return {
            replyKey,
            channelId,
            ...extraPayload
        }
    }
}
