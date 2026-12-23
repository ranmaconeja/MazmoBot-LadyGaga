import { HttpService, Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { readImageSize } from '../util/image-size';

export type ChatImage = { url: string, width: number, height: number };

/**
 * Imágenes en el chat de Mazmo (23/12/2026).
 *
 * Mazmo dejó de convertir el markdown ![alt](url) en imagen: ahora lo muestra
 * como un link rojo. Inspeccionando la web (DevTools) se vio que:
 *  1. Primero "importa" la imagen externa a su CDN: POST {url} → responde
 *     { url: "https://prod.mazmocdn.com/feed/media/<id>.gif" }.
 *  2. Después manda el mensaje con contentType "html" y en rawContent un
 *     <img src="..." width="498px" height="498px" data-width="498px" data-align="center">.
 *
 * Las imágenes importadas se guardan en Turso (media_cache) para no volver a
 * importar el mismo GIF en cada ban.
 */
@Injectable()
export class MediaService {
    private readonly logger = new Logger('MediaService');
    private readonly MAX_WIDTH = 498;

    constructor(
        private readonly httpService: HttpService,
        private readonly databaseService: DatabaseService,
    ) {
    }

    // endpoint que funcionó la última vez (dura mientras la función siga "caliente")
    private workingImportUrl: string | null = null;

    /**
     * Endpoints de import a probar. En DevTools la petición se llama "import"
     * y devuelve una URL de /feed/media/, pero la dirección exacta no está
     * confirmada: si MAZMO_MEDIA_IMPORT_URL está cargada se usa solo esa; si no,
     * se prueban estas en orden y se loguea cuál anduvo.
     */
    private importUrls(): string[] {
        if (process.env.MAZMO_MEDIA_IMPORT_URL) {
            return [process.env.MAZMO_MEDIA_IMPORT_URL];
        }
        const base = (process.env.MAZMO_API_BASE || 'https://api.mazmo.net').replace(/\/+$/, '');
        const candidates = [
            `${base}/feed/media/import`,
            `${base}/media/import`,
            `${base}/chat/media/import`,
            `${base}/feed/import`,
            `${base}/import`,
        ];
        return this.workingImportUrl ? [this.workingImportUrl, ...candidates.filter(c => c !== this.workingImportUrl)] : candidates;
    }

    async prepare(originalUrl: string): Promise<ChatImage> {
        const cached = await this.getCached(originalUrl);
        if (cached) {
            return cached;
        }

        const size = await this.fetchSize(originalUrl);
        const imported = await this.importToMazmo(originalUrl);
        const image: ChatImage = { url: imported ?? originalUrl, ...this.fit(size) };

        // solo se guarda si se pudo importar (si no, se reintenta la próxima vez)
        if (imported) {
            await this.saveCached(originalUrl, image);
        }
        return image;
    }

    /** <img> con los mismos atributos que usa la web de Mazmo. */
    toHtml(image: ChatImage): string {
        const src = image.url.replace(/"/g, '&quot;');
        return `<img src="${src}" width="${image.width}px" height="${image.height}px" data-width="${image.width}px" data-align="center">`;
    }

    private fit(size: { width: number, height: number } | null): { width: number, height: number } {
        if (!size || !size.width || !size.height) {
            return { width: this.MAX_WIDTH, height: Math.round(this.MAX_WIDTH * 0.75) };
        }
        if (size.width <= this.MAX_WIDTH) {
            return size;
        }
        return { width: this.MAX_WIDTH, height: Math.round(size.height * this.MAX_WIDTH / size.width) };
    }

    private async fetchSize(url: string): Promise<{ width: number, height: number } | null> {
        try {
            const res = await this.httpService.get(url, {
                responseType: 'arraybuffer',
                headers: { Range: 'bytes=0-131071' },
                maxContentLength: 20 * 1024 * 1024,
                timeout: 8000,
            }).toPromise();
            return readImageSize(Buffer.from(res.data));
        } catch (e) {
            this.logger.warn(`No se pudo leer el tamaño de ${url}: ${e?.message}`);
            return null;
        }
    }

    private async importToMazmo(url: string): Promise<string | null> {
        for (const endpoint of this.importUrls()) {
            try {
                const res = await this.httpService.post(endpoint, { url }, {
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${process.env.MAZMO_ORG_TOKEN}`,
                    },
                    timeout: 15000,
                }).toPromise();
                const imported = res?.data?.url ?? res?.data?.data?.url;
                if (imported && /mazmocdn\.com/.test(String(imported))) {
                    this.workingImportUrl = endpoint;
                    this.logger.log(`Imagen importada a Mazmo con ${endpoint}: ${url} → ${imported}`);
                    return imported;
                }
                this.logger.warn(`Import con ${endpoint} sin url de Mazmo en la respuesta: ${String(JSON.stringify(res?.data)).slice(0, 200)}`);
            } catch (e) {
                this.logger.warn(`Import con ${endpoint} falló: status ${e?.response?.status}, body: ${String(JSON.stringify(e?.response?.data)).slice(0, 200)}`);
            }
        }
        this.logger.error(`No se pudo importar ${url} con ningún endpoint: se manda la imagen original (Mazmo probablemente no la muestre)`);
        return null;
    }

    private async getCached(url: string): Promise<ChatImage | null> {
        try {
            const result = await this.databaseService.getClient().execute({
                sql: 'SELECT cdnUrl, width, height FROM media_cache WHERE url = ?',
                args: [url],
            });
            const row = result.rows[0] as any;
            return row ? { url: String(row.cdnUrl), width: Number(row.width), height: Number(row.height) } : null;
        } catch (e) {
            return null;
        }
    }

    private async saveCached(url: string, image: ChatImage): Promise<void> {
        try {
            await this.databaseService.getClient().execute({
                sql: `INSERT INTO media_cache (url, cdnUrl, width, height, createdAt) VALUES (?, ?, ?, ?, ?)
                      ON CONFLICT(url) DO UPDATE SET cdnUrl = excluded.cdnUrl, width = excluded.width, height = excluded.height`,
                args: [url, image.url, image.width, image.height, new Date().toISOString()],
            });
        } catch (e) {
            this.logger.warn(`No se pudo guardar en media_cache: ${e?.message}`);
        }
    }
}
