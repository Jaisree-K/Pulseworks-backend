import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { PDFParse } from 'pdf-parse';
import Task from '../models/Task.js';
import { uploadsDir, ALLOWED_MIME_TYPES } from '../middleware/uploadMiddleware.js';

const GEMINI_MODEL = 'gemini-2.5-flash';
const MAX_DOCUMENT_SIZE = 5 * 1024 * 1024; // 5 MB

const getGeminiClient = () => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'your_gemini_api_key' || apiKey.trim() === '') {
    const error = new Error(
      'Gemini API key is not configured on the server. Please set GEMINI_API_KEY in backend/.env.'
    );
    error.statusCode = 503;
    throw error;
  }
  return new GoogleGenAI({ apiKey });
};

// @desc    Generate AI summary for a task
// @route   POST /api/ai/summarise
// @access  Private
const summariseTask = async (req, res, next) => {
  try {
    const { title, description = '', taskId } = req.body;

    if (!title || typeof title !== 'string' || title.trim().length === 0) {
      return res.status(400).json({ message: 'Task title is required for summarisation' });
    }

    let task = null;
    if (taskId) {
      task = await Task.findById(taskId);
      if (!task) {
        return res.status(404).json({ message: 'Task not found' });
      }
      if (
        task.createdBy.toString() !== req.user._id.toString() &&
        req.user.role !== 'admin'
      ) {
        return res.status(403).json({ message: 'Not authorized to access this task' });
      }
    }

    const ai = getGeminiClient();

    const prompt = [
      'You are an executive assistant inside PulseWorks AI, a task management workspace.',
      'Summarise the following task clearly and concisely in 2 to 4 bullet points or short sentences, highlighting the main goal and key action items.',
      '',
      `Task Title: ${title.trim()}`,
      `Task Description: ${description.trim() || 'No description provided.'}`,
    ].join('\n');

    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: prompt,
    });

    const summary = response?.text?.trim();
    if (!summary) {
      return res.status(502).json({ message: 'Gemini did not return a valid summary' });
    }

    if (task) {
      task.aiSummary = summary;
      await task.save();
    }

    res.status(200).json({ summary });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    console.error('Gemini summarise error:', error.message);
    return res.status(502).json({
      message: `AI summarisation failed: ${error.message || 'Unable to reach Gemini API'}`,
    });
  }
};

// @desc    Ask questions about uploaded task documents (PDF, PNG, JPG, JPEG)
// @route   POST /api/ai/ask-documents
// @access  Private
const askDocuments = async (req, res, next) => {
  try {
    const { taskId, question, attachmentId } = req.body;

    if (!taskId) {
      return res.status(400).json({ message: 'taskId is required' });
    }

    if (!question || typeof question !== 'string' || question.trim().length < 2) {
      return res.status(400).json({ message: 'Please enter a valid question (at least 2 characters)' });
    }

    const task = await Task.findById(taskId);
    if (!task) {
      return res.status(404).json({ message: 'Task not found' });
    }

    if (
      task.createdBy.toString() !== req.user._id.toString() &&
      req.user.role !== 'admin'
    ) {
      return res.status(403).json({ message: 'Not authorized to access this task' });
    }

    if (!task.attachments || task.attachments.length === 0) {
      return res.status(400).json({
        message: 'No attachments found on this task. Upload a PDF, PNG, JPG, or JPEG document first.',
      });
    }

    let targetAttachments = task.attachments;
    if (attachmentId) {
      const selected = task.attachments.id(attachmentId);
      if (!selected) {
        return res.status(404).json({ message: 'Selected attachment not found on this task' });
      }
      targetAttachments = [selected];
    }

    const ai = getGeminiClient();

    const contentsParts = [];
    const textContextBlocks = [];
    const sources = [];
    const failedFiles = [];

    for (const att of targetAttachments) {
      if (!ALLOWED_MIME_TYPES.has(att.mimeType)) {
        failedFiles.push(`${att.originalName} (unsupported file type)`);
        continue;
      }

      if (att.size > MAX_DOCUMENT_SIZE) {
        failedFiles.push(`${att.originalName} (exceeds 5 MB limit)`);
        continue;
      }

      const filePath = path.join(uploadsDir, att.filename);
      if (!fs.existsSync(filePath)) {
        failedFiles.push(`${att.originalName} (file missing on server)`);
        continue;
      }

      const buffer = fs.readFileSync(filePath);

      if (att.mimeType === 'application/pdf') {
        let parser;
        try {
          parser = new PDFParse({ data: buffer });
          const parsed = await parser.getText();
          const extractedText = (parsed?.text || '').trim();
          const totalPages = parsed?.total || parsed?.pages?.length || null;

          if (!extractedText) {
            failedFiles.push(`${att.originalName} (no extractable text found in PDF)`);
            continue;
          }

          const truncatedText = extractedText.slice(0, 25000);
          textContextBlocks.push(
            `--- Document: ${att.originalName}${totalPages ? ` (${totalPages} pages)` : ''} ---\n${truncatedText}`
          );
          sources.push({
            name: att.originalName,
            type: 'PDF',
            pages: totalPages,
            label: totalPages ? `${att.originalName} (${totalPages}p)` : att.originalName,
          });
        } catch (pdfErr) {
          failedFiles.push(`${att.originalName} (PDF extraction failed: ${pdfErr.message})`);
        } finally {
          if (parser && typeof parser.destroy === 'function') {
            await parser.destroy().catch(() => {});
          }
        }
      } else {
        // Image attachment (PNG, JPG, JPEG)
        const base64Data = buffer.toString('base64');
        contentsParts.push({
          inlineData: {
            mimeType: att.mimeType,
            data: base64Data,
          },
        });
        sources.push({
          name: att.originalName,
          type: 'Image',
          label: att.originalName,
        });
      }
    }

    if (sources.length === 0) {
      return res.status(422).json({
        message:
          failedFiles.length > 0
            ? `Could not process the attached document(s): ${failedFiles.join('; ')}`
            : 'No readable documents could be processed.',
      });
    }

    const instructionPrompt = [
      'You are the PulseWorks AI Document Assistant.',
      'Answer the user question strictly based on the attached document content (extracted PDF text and/or attached images).',
      'If the answer is not present in the provided documents, state clearly that the documents do not contain that information. Never fabricate details.',
      'Keep your answer clear, concise, and cite the document filename where relevant.',
      '',
      `Task Title: ${task.title}`,
      textContextBlocks.length > 0 ? `\nExtracted Document Text:\n${textContextBlocks.join('\n\n')}` : '',
      `\nUser Question: ${question.trim()}`,
    ]
      .filter(Boolean)
      .join('\n');

    contentsParts.push({ text: instructionPrompt });

    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: contentsParts,
    });

    const answer = response?.text?.trim();
    if (!answer) {
      return res.status(502).json({ message: 'Gemini did not return an answer' });
    }

    res.status(200).json({
      answer,
      sources,
      warnings: failedFiles.length > 0 ? failedFiles : undefined,
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    console.error('Gemini ask-documents error:', error.message);
    return res.status(502).json({
      message: `Document assistant failed: ${error.message || 'Unable to reach Gemini API'}`,
    });
  }
};

export {
  summariseTask,
  askDocuments,
};
