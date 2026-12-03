import { CommandHandler, RoomMessage } from '../types';
import { Request, Response } from 'express';
import { Injectable } from '@nestjs/common';
import { BotService } from '../services/bot.service';
import { MessagesService } from '../services/messages.service';
import { BanStatsRepository } from '../database/ban-stats.repository';
import { formatPejelagartos } from '../util/pejelagartos';
import { ModeratorsService } from '../services/moderators.service';

/**
 * Uso: !banranking (sin argumentos). Público y gratis.
 * Muestra el top 10 de moderadores por cantidad de bans ("Pejelagartos"),
 * según lo que va contando /new_ban (ver app.controller.ts → onNewBan).
 */
@Injectable()
export class BanRankingHandler implements CommandHandler {
    private readonly MEDALS = ['🥇', '🥈', '🥉'];

    constructor(
        private readonly botService: BotService,
        private readonly messagesService: MessagesService,
        private readonly banStatsRepository: BanStatsRepository,
        private readonly moderatorsService: ModeratorsService,
    ) {
    }

    getSignature(): string {
        return '!banranking';
    }

    async handleCommand(req: Request, res: Response, message: string): Promise<void> {
        const body = req.body as RoomMessage;
        const channelId = body.message.channel.id;

        const ranking = await this.banStatsRepository.getRanking(10);
        if (!ranking.length) {
            await this.botService.sendReply(body.key, channelId, this.messagesService.get('BAN_RANKING_VACIO'));
            return;
        }

        // 03/12/2026: siempre el nick, nunca el ID. Si en la base no quedó
        // guardado el username (p. ej. falló la consulta al momento del ban),
        // se busca ahora en Mazmo y se guarda para la próxima.
        const missing = ranking.filter(stat => !stat.username);
        if (missing.length) {
            const users = await this.botService.getUsersByIds(missing.map(stat => stat.modId)).catch(() => new Map());
            for (const stat of missing) {
                const username = users.get(stat.modId)?.username;
                if (username) {
                    stat.username = username;
                    await this.banStatsRepository.updateUsername(stat.modId, username).catch(() => undefined);
                }
            }
        }

        // si Mazmo no dio el nick, se usa el anotado en moderadores.txt
        for (const stat of ranking) {
            if (!stat.username) {
                stat.username = this.moderatorsService.getNick(stat.modId) ?? null;
            }
        }

        const lines = ranking.map((stat, i) => {
            const position = this.MEDALS[i] ?? `${i + 1}.`;
            const name = stat.username ? `@${String(stat.username).replace(/^@/, '')}` : '(nick no disponible)';
            return `${position} ${name}: ${formatPejelagartos(stat.count)}`;
        });

        const text = this.messagesService.get('BAN_RANKING', { RANKING: lines.join('\n') });
        await this.botService.sendReply(body.key, channelId, text);
    }
}
