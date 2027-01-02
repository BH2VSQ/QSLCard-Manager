import express from 'express';
import multer from 'multer';
import { importDatabaseFiles } from '../db/sqljs-adapter.js';
import { reloadPrintQueueFromDatabase } from '../services/printQueueStore.js';
import {
  decodeLegacyWebPack,
  decodePortablePack,
  exportPortableData,
  importPortableData,
} from '../services/portablePack.js';

const router = express.Router();
const MAX_PACK_BYTES = Number(process.env.QSL_PACK_MAX_BYTES || 256 * 1024 * 1024);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PACK_BYTES },
});

router.get('/export', (req, res) => {
  try {
    const pack = Buffer.from(JSON.stringify(exportPortableData({ theme: req.query.theme })), 'utf8');
    const date = new Date().toISOString().replace(/[:.]/g, '-');
    res.setHeader('Content-Type', 'application/vnd.qsl-manager.pack+json');
    res.setHeader('Content-Disposition', `attachment; filename="qsl-manager-${date}.pack"`);
    res.setHeader('Content-Length', String(pack.length));
    res.send(pack);
  } catch (error) {
    console.error('Database pack export failed:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/import', upload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, error: 'Please upload a .pack file' });
    if (!req.file.originalname.toLowerCase().endsWith('.pack')) {
      return res.status(400).json({ success: false, error: 'Only .pack files are accepted' });
    }

    const legacy = decodeLegacyWebPack(req.file.buffer);
    if (legacy) {
      const restored = importDatabaseFiles(legacy.main, legacy.address);
      reloadPrintQueueFromDatabase();
      return res.json({
        success: true,
        message: 'Legacy web database pack restored',
        restored,
        mode: 'replace',
        legacy: true,
      });
    }

    const decoded = decodePortablePack(req.file.buffer);
    const result = importPortableData(decoded);
    reloadPrintQueueFromDatabase();
    return res.json({
      success: true,
      message: result.mode === 'replace'
        ? 'Complete database snapshot restored'
        : 'Mobile cache merged into the server database',
      ...result,
      created_at: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Database pack import failed:', error);
    res.status(400).json({ success: false, error: error.message });
  }
});

export default router;
