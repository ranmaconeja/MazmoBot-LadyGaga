import { CommandHandler, RoomMessage } from '../types';
import { Request, Response } from 'express';
import { Injectable } from '@nestjs/common';
import { BotService } from '../services/bot.service';
import { MessagesService } from '../services/messages.service';
import { ModeratorsService } from '../services/moderators.service';

@Injectable()
export class StaffHandler implements CommandHandler {
    constructor(
        private readonly botService: BotService,
        private readonly messagesService: MessagesService,
        private readonly moderatorsService: ModeratorsService,
    ) {
    }

    getSignature(): string {
        return '!staff';
    }

    async handleCommand(req: Request, res: Response, message: string) {
        const body = req.body as RoomMessage;
        const moderatorIds = this.moderatorsService.getModeratorIds();

        // 03/12/2026: siempre el nick, nunca el ID numérico
        // una sola consulta para todos (GET /users?ids=...)
        const users = await this.botService.getUsersByIds(moderatorIds).catch(() => new Map());
        const lines = moderatorIds.map(id => {
            const nick = users.get(String(id))?.username ?? this.moderatorsService.getNick(id);
            return nick ? `- @${nick}` : '- (nick no disponible)';
        });

        const text = this.messagesService.get('STAFF', {
            MODERATORS: lines.length ? lines.join('\n') : '(sin moderadores configurados)',
        });
        await this.botService.sendReply(body.key, body.message.channel.id, text);
    }
}
