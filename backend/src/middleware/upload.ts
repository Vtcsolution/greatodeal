import multer from 'multer';
import path from 'path';
import fs from 'fs';

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    let folder = 'uploads/blogs';
    if (file.fieldname === 'authorImage') folder = 'uploads/authors';
    else if (file.fieldname === 'images') folder = 'uploads/portfolio';
    fs.mkdirSync(folder, { recursive: true });
    cb(null, folder);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    // Never trust the uploaded name's extension: derive a safe one from the
    // (already-validated) MIME type, so the stored file can only ever be a
    // known image extension — no `.php`, `.html`, `.jpg.svg`, etc.
    const ext = EXT_BY_MIME[file.mimetype] ?? '.jpg';
    cb(null, `${uniqueSuffix}${ext}`);
  },
});

// Exact (anchored) allowlist — a substring match like `/jpg/` would wrongly
// pass `x.jpghtml` or `image/jpeg-attack`.
const ALLOWED_EXT = /\.(jpe?g|png|gif|webp)$/i;
const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
};

const fileFilter = (req: Express.Request, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  const extOk = ALLOWED_EXT.test(path.extname(file.originalname).toLowerCase());
  const mimeOk = Object.prototype.hasOwnProperty.call(EXT_BY_MIME, file.mimetype.toLowerCase());
  if (extOk && mimeOk) {
    cb(null, true);
  } else {
    cb(new Error('Only image files are allowed'));
  }
};

export const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 8 * 1024 * 1024 },
});
