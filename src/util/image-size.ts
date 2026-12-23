/**
 * Lee ancho y alto de una imagen a partir de sus primeros bytes
 * (GIF, PNG, JPEG y WebP), sin librerías. Devuelve null si no lo reconoce.
 */
export function readImageSize(buf: Buffer): { width: number, height: number } | null {
    if (!buf || buf.length < 24) {
        return null;
    }
    // GIF: "GIF87a"/"GIF89a", ancho y alto en little endian en los bytes 6-9
    if (buf.toString('ascii', 0, 3) === 'GIF') {
        return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    }
    // PNG: firma de 8 bytes, después el chunk IHDR con ancho/alto big endian
    if (buf.readUInt32BE(0) === 0x89504e47) {
        return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    // WebP: "RIFF....WEBP" + VP8 / VP8L / VP8X
    if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP' && buf.length >= 30) {
        const chunk = buf.toString('ascii', 12, 16);
        if (chunk === 'VP8X') {
            return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
        }
        if (chunk === 'VP8 ') {
            return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
        }
        if (chunk === 'VP8L') {
            const b = buf.readUInt32LE(21);
            return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
        }
    }
    // JPEG: se recorren los segmentos hasta un SOF (C0-CF salvo C4, C8, CC)
    if (buf[0] === 0xff && buf[1] === 0xd8) {
        let offset = 2;
        while (offset + 9 < buf.length) {
            if (buf[offset] !== 0xff) {
                offset++;
                continue;
            }
            const marker = buf[offset + 1];
            if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
                return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) };
            }
            const length = buf.readUInt16BE(offset + 2);
            offset += 2 + length;
        }
    }
    return null;
}
