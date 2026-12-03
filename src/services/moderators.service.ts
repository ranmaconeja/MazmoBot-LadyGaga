import { Injectable } from '@nestjs/common';
import * as fs from 'fs';
import { resolveConfigPath } from '../util/config-path';

/**
 * Carga config/moderadores.txt (un ID de usuario por línea, # para comentarios)
 * y permite validar si un usuario es moderador. El dueño del bot (OWNER_ID en .env)
 * siempre es considerado moderador.
 */
@Injectable()
export class ModeratorsService {
    private moderatorIds: Set<string> = new Set();
    // 03/12/2026: nick opcional al lado del ID ("190880 @mrsdoubtfire"), para
    // mostrar nicks aunque la consulta de perfiles a Mazmo falle
    private nicks: Map<string, string> = new Map();

    constructor() {
        this.load();
    }

    private load() {
        const modsPath = resolveConfigPath('moderadores.txt');
        const raw = fs.readFileSync(modsPath, 'utf-8');

        this.moderatorIds = new Set();
        this.nicks = new Map();
        for (const rawLine of raw.split('\n')) {
            const line = rawLine.trim();
            if (!line || line.startsWith('#')) {
                continue;
            }
            // formato: ID [@nick]   (lo que venga después de un # es comentario)
            const [id, nick] = line.split('#')[0].trim().split(/\s+/);
            if (!id) {
                continue;
            }
            this.moderatorIds.add(id);
            if (nick) {
                this.nicks.set(id, nick.replace(/^@/, ''));
            }
        }
    }

    isModerator(userId: number | string): boolean {
        const id = String(userId);
        return id === process.env.OWNER_ID || this.moderatorIds.has(id);
    }

    /** Nick anotado en moderadores.txt para ese ID (OWNER_NICK en .env para el owner). */
    getNick(userId: number | string): string | undefined {
        const id = String(userId);
        if (id === process.env.OWNER_ID && process.env.OWNER_NICK) {
            return process.env.OWNER_NICK.replace(/^@/, '');
        }
        return this.nicks.get(id);
    }

    getModeratorIds(): string[] {
        return Array.from(this.moderatorIds);
    }
}
