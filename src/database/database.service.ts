import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { createClient, Client } from '@libsql/client';

/**
 * Maneja la conexión a Turso (SQLite-compatible, alojado). Reemplaza a la base
 * SQLite en archivo local (better-sqlite3) porque en Vercel el filesystem es
 * efímero y no persiste entre invocaciones de la función serverless.
 *
 * Requiere dos variables de entorno:
 * - TURSO_DATABASE_URL: la URL de tu base (ej: libsql://tu-base-tuusuario.turso.io)
 * - TURSO_AUTH_TOKEN: el token de autenticación (se generan ambos desde el dashboard
 *   de Turso o con `turso db show` / `turso db tokens create`)
 */
@Injectable()
export class DatabaseService implements OnModuleInit {
    private readonly logger = new Logger('DatabaseService');
    private client: Client;

    async onModuleInit() {
        const url = process.env.TURSO_DATABASE_URL;
        const authToken = process.env.TURSO_AUTH_TOKEN;

        if (!url || !authToken) {
            this.logger.error('Faltan TURSO_DATABASE_URL y/o TURSO_AUTH_TOKEN en las variables de entorno: el sistema de puntos no va a funcionar.');
        }

        this.client = createClient({ url, authToken });

        // batch() manda las 3 sentencias en un solo round-trip a Turso, en vez de
        // esperar 3 respuestas secuenciales — achica la latencia de cada cold start
        await this.client.batch([
            `CREATE TABLE IF NOT EXISTS points (
                userId TEXT PRIMARY KEY,
                points INTEGER NOT NULL DEFAULT 0,
                updatedAt TEXT NOT NULL,
                lastRenewal TEXT
            )`,
            `CREATE TABLE IF NOT EXISTS player_queue (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                link TEXT NOT NULL,
                requestedBy TEXT NOT NULL,
                createdAt TEXT NOT NULL,
                consumed INTEGER NOT NULL DEFAULT 0
            )`,
            `CREATE TABLE IF NOT EXISTS player_status (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                lastPollAt TEXT
            )`,
            `CREATE TABLE IF NOT EXISTS question_of_day (
                date TEXT PRIMARY KEY,
                question TEXT NOT NULL,
                createdAt TEXT NOT NULL
            )`,
            `CREATE TABLE IF NOT EXISTS command_cooldowns (
                userId TEXT NOT NULL,
                command TEXT NOT NULL,
                lastUsedAt TEXT NOT NULL,
                PRIMARY KEY (userId, command)
            )`,
            `CREATE TABLE IF NOT EXISTS dato_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                dato TEXT NOT NULL,
                createdAt TEXT NOT NULL
            )`,
            `CREATE TABLE IF NOT EXISTS music_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                artist TEXT NOT NULL,
                title TEXT NOT NULL,
                suggestion TEXT NOT NULL,
                createdAt TEXT NOT NULL
            )`,
            `CREATE TABLE IF NOT EXISTS hangman_game (
                channelId TEXT PRIMARY KEY,
                word TEXT NOT NULL,
                guessedLetters TEXT NOT NULL DEFAULT '',
                wrongLetters TEXT NOT NULL DEFAULT '',
                wrongCount INTEGER NOT NULL DEFAULT 0,
                startedBy TEXT NOT NULL,
                startedAt TEXT NOT NULL
            )`,
            `CREATE TABLE IF NOT EXISTS hangman_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                word TEXT NOT NULL,
                createdAt TEXT NOT NULL
            )`,
            `CREATE TABLE IF NOT EXISTS tarot_daily (
                userId TEXT NOT NULL,
                date TEXT NOT NULL,
                carta1 TEXT NOT NULL,
                orientacion1 TEXT NOT NULL,
                significado1 TEXT NOT NULL,
                carta2 TEXT NOT NULL,
                orientacion2 TEXT NOT NULL,
                significado2 TEXT NOT NULL,
                createdAt TEXT NOT NULL,
                PRIMARY KEY (userId, date)
            )`,
            // contador de bans por moderador (ver ban-stats.repository.ts)
            `CREATE TABLE IF NOT EXISTS ban_stats (
                modId TEXT PRIMARY KEY,
                username TEXT,
                count INTEGER NOT NULL DEFAULT 0,
                updatedAt TEXT NOT NULL
            )`,
            // quién pidió cada !ban, para atribuirlo cuando el webhook de
            // channel.ban llega con la organización como autora del ban
            `CREATE TABLE IF NOT EXISTS pending_bans (
                bannedUserId TEXT PRIMARY KEY,
                modId TEXT NOT NULL,
                createdAt TEXT NOT NULL
            )`,
            // último ban procesado por usuario baneado, para no contar dos
            // veces cuando Mazmo reintenta el mismo webhook
            // imágenes ya importadas al CDN de Mazmo (ver media.service.ts)
            `CREATE TABLE IF NOT EXISTS media_cache (
                url TEXT PRIMARY KEY,
                cdnUrl TEXT NOT NULL,
                width INTEGER NOT NULL,
                height INTEGER NOT NULL,
                createdAt TEXT NOT NULL
            )`,
            `CREATE TABLE IF NOT EXISTS ban_events (
                bannedUserId TEXT PRIMARY KEY,
                processedAt TEXT NOT NULL
            )`,
        ], 'write');
    }

    getClient(): Client {
        return this.client;
    }
}
