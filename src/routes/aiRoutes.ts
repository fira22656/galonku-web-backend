import { Router } from 'express';
import { authenticateToken, AuthRequest } from '../middleware/auth.js';
import { upload } from '../middleware/upload.js';
import { processGalonImage, chatWithGalonAI } from '../aiServices/geminiService.js';

const router = Router();

// POST /api/ai/chat -> Chatbot GalonKu
router.post('/chat', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const { message } = req.body;
    if (!message) {
      return res.status(400).json({ success: false, message: 'Pesan tidak boleh kosong' });
    }
    const result = await chatWithGalonAI(req.user.id, message);
    res.json({ success: true, data: result });
  } catch (error: any) {
    console.error('Error AI Chat:', error);
    res.status(500).json({ success: false, message: 'Gagal memproses chat AI', error: error.message });
  }
});

// POST /api/ai/scan -> Scan Foto Galon
router.post('/scan', authenticateToken, upload.single('image'), async (req: AuthRequest, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'File gambar wajib diunggah' });
    }
    const result = await processGalonImage(req.user.id, req.file.path);
    res.json({ success: true, data: result });
  } catch (error: any) {
    console.error('Error AI Scan:', error);
    res.status(500).json({ success: false, message: 'Gagal memproses gambar AI', error: error.message });
  }
});

export default router;