import { Injectable, Logger } from '@nestjs/common';
import { BotService } from '../../services/bot.service';
import { MessagesService } from '../../services/messages.service';

@Injectable()
export class WelcomeService {
    private readonly logger = new Logger('WelcomeService');

    constructor(
        private readonly botService: BotService,
        private readonly messagesService: MessagesService,
    ) {
    }

    /**
     * Envía el mensaje de bienvenida (bloque [BIENVENIDA]) por privado a un usuario.
     *
     * 22/09/2026: antes recibía el body entero con el formato viejo de bots
     * (body.key, body.message.channel.id, body.message.author.id), que con la
     * cuenta de Organización llegaba undefined en /user_enter. Ahora recibe
     * los IDs ya extraídos, y cada caller se encarga de sacarlos de su payload.
     * replyKey vacío: ya no se usa, autentica con MAZMO_ORG_TOKEN (bot.service.ts).
     *
     * 03/12/2026: con announce = true (entrada real al canal) además publica en
     * el canal "Bienvenido @username, las reglas fueron entregadas..." (bloque
     * [BIENVENIDA_PUBLICA]). Siempre con el nick, nunca con el ID numérico: si no
     * se consigue el username, se usa [BIENVENIDA_PUBLICA_SIN_NOMBRE].
     * !bienvenida (reenvío manual) usa announce = false, solo privado.
     */
    async welcomeUser(channelId: number | string, userId: number | string, announce = false, knownUsername?: string) {
        const text = this.messagesService.get('BIENVENIDA');
        await this.botService.notifyUser('', String(channelId), Number(userId), text);

        if (!announce) {
            return;
        }

        let username = knownUsername;
        if (!username) {
            try {
                const user = await this.botService.getUserData(Number(userId));
                username = user?.username;
            } catch (e) {
                this.logger.warn(`No se pudo obtener el username de ${userId} para la bienvenida pública: ${e.message}`);
            }
        }

        const publicText = username
            ? this.messagesService.get('BIENVENIDA_PUBLICA', { USERNAME: String(username).replace(/^@/, '') })
            : this.messagesService.get('BIENVENIDA_PUBLICA_SIN_NOMBRE');
        await this.botService.sendReply('', String(channelId), publicText);
    }
}
