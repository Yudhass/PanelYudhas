const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const AdmZip = require('adm-zip');
const { readPanelSettings } = require('./settings');
const router = express.Router();

const upload = multer({ dest: '/tmp/yudha-panel-uploads/' });

function extractZipWithSkip(zip, outDir, skipList) {
  const resolvedOut = path.resolve(outDir);
  const skipSet = new Set(Array.isArray(skipList) ? skipList.map(s => String(s || '').replace(/^\/+/, '')) : []);
  if (!skipSet.size) {
    zip.extractAllTo(resolvedOut, true);
    return;
  }
  for (const entry of zip.getEntries()) {
    const entryRel = String(entry.entryName || '').replace(/^\/+/, '');
    if (!entryRel) continue;
    const targetPath = path.resolve(resolvedOut, entryRel);
    if (!targetPath.startsWith(resolvedOut + path.sep) && targetPath !== resolvedOut) continue;
    if (entry.isDirectory) {
      fs.mkdirSync(targetPath, { recursive: true });
      continue;
    }
    if (skipSet.has(entryRel)) continue;
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, entry.getData());
  }
}

function getZipConflicts(zip, destDir) {
  const resolvedDest = path.resolve(destDir);
  const conflicts = [];
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    const entryRel = String(entry.entryName || '').replace(/^\/+/, '');
    if (!entryRel) continue;
    const targetFile = path.resolve(resolvedDest, entryRel);
    if (!targetFile.startsWith(resolvedDest + path.sep) && targetFile !== resolvedDest) continue;
    if (fs.existsSync(targetFile)) {
      conflicts.push(entryRel);
    }
  }
  return conflicts;
}

router.get('/list', (req, res) => {
  const targetDir = path.resolve(req.query.path || process.env.DEFAULT_FILE_ROOT || '/var/www');
  if (!fs.existsSync(targetDir)) return res.status(404).json({ error: 'Direktori tidak ditemukan' });

  try {
    const entries = fs.readdirSync(targetDir, { withFileTypes: true });
    const items = entries.map((entry) => {
      const fullPath = path.join(targetDir, entry.name);
      let size = 0;
      let mtime = null;
      try {
        const stat = fs.statSync(fullPath);
        size = stat.size;
        mtime = stat.mtime;
      } catch {}
      return {
        name: entry.name,
        path: fullPath,
        isDirectory: entry.isDirectory(),
        size,
        mtime
      };
    }).sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name));

    res.json({
      currentPath: targetDir,
      parentPath: path.dirname(targetDir),
      items
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/read', (req, res) => {
  const filePath = path.resolve(req.query.path || '');
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'File tidak ditemukan' });
  try {
    const stat = fs.statSync(filePath);
    if (stat.isDirectory()) return res.status(400).json({ error: 'Target adalah direktori' });
    if (stat.size > 5 * 1024 * 1024) return res.status(400).json({ error: 'File lebih besar dari 5MB' });
    const content = fs.readFileSync(filePath, 'utf8');
    res.json({ path: filePath, name: path.basename(filePath), content });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/write', (req, res) => {
  const { filePath, content } = req.body;
  if (!filePath) return res.status(400).json({ error: 'Path wajib diisi' });
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content ?? '', 'utf8');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/mkdir', (req, res) => {
  const { targetPath } = req.body;
  if (!targetPath) return res.status(400).json({ error: 'Path wajib diisi' });
  try {
    fs.mkdirSync(targetPath, { recursive: true });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/rename', (req, res) => {
  const { oldPath, newPath } = req.body;
  if (!oldPath || !newPath) return res.status(400).json({ error: 'Path lama dan baru wajib diisi' });
  try {
    fs.renameSync(oldPath, newPath);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/move', (req, res) => {
  const { sourcePaths, destDir } = req.body || {};
  if (!Array.isArray(sourcePaths) || !sourcePaths.length) {
    return res.status(400).json({ error: 'Pilih minimal satu berkas atau folder' });
  }
  if (!destDir || !String(destDir).trim()) {
    return res.status(400).json({ error: 'Direktori tujuan wajib diisi' });
  }

  const resolvedDestDir = path.resolve(String(destDir).trim());
  try {
    fs.mkdirSync(resolvedDestDir, { recursive: true });
    let movedCount = 0;

    for (const rawSrc of sourcePaths) {
      if (!rawSrc) continue;
      const resolvedSrc = path.resolve(rawSrc);
      if (!fs.existsSync(resolvedSrc)) continue;

      if (resolvedDestDir === resolvedSrc || resolvedDestDir.startsWith(resolvedSrc + path.sep)) {
        return res.status(400).json({ error: `Tidak dapat memindahkan ${path.basename(resolvedSrc)} ke dalam dirinya sendiri` });
      }

      const targetPath = path.join(resolvedDestDir, path.basename(resolvedSrc));
      if (targetPath === resolvedSrc) continue;

      try {
        fs.renameSync(resolvedSrc, targetPath);
      } catch (err) {
        if (err.code === 'EXDEV') {
          fs.cpSync(resolvedSrc, targetPath, { recursive: true });
          fs.rmSync(resolvedSrc, { recursive: true, force: true });
        } else {
          throw err;
        }
      }
      movedCount++;
    }

    res.json({ success: true, movedCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/delete', (req, res) => {
  const { targetPath, targetPaths } = req.body || {};
  const list = Array.isArray(targetPaths) && targetPaths.length
    ? targetPaths
    : (targetPath ? [targetPath] : []);

  if (!list.length) return res.status(400).json({ error: 'Path tidak valid' });

  try {
    let deletedCount = 0;
    for (const rawPath of list) {
      if (!rawPath) continue;
      const resolved = path.resolve(rawPath);
      if (resolved === '/') return res.status(400).json({ error: 'Tidak dapat menghapus root direktori (/)' });
      fs.rmSync(resolved, { recursive: true, force: true });
      deletedCount++;
    }
    res.json({ success: true, deletedCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/check-conflicts', (req, res) => {
  const destDir = path.resolve(req.body?.destDir || '/var/www');
  const relativePaths = Array.isArray(req.body?.relativePaths) ? req.body.relativePaths : [];
  try {
    const conflicts = [];
    for (const rawRel of relativePaths) {
      const rel = String(rawRel || '').replace(/^\/+/, '');
      if (!rel) continue;
      const targetFile = path.resolve(destDir, rel);
      if (!targetFile.startsWith(destDir + path.sep) && targetFile !== destDir) continue;
      if (fs.existsSync(targetFile)) {
        conflicts.push(rel);
      }
    }
    res.json({ conflicts });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/upload', (req, res, next) => {
  const maxMb = Number(readPanelSettings().uploadMaxSizeMb) || 50;
  const dynUpload = multer({ dest: '/tmp/yudha-panel-uploads/', limits: { fileSize: maxMb * 1024 * 1024 } }).array('files');
  dynUpload(req, res, (err) => {
    if (err) return res.status(400).json({ error: `Upload gagal: ${err.message} (maks ${maxMb} MB)` });
    next();
  });
}, (req, res) => {
  const destDir = path.resolve(req.body.destDir || '/var/www');
  const autoExtract = req.body.autoExtract === 'true';
  const overwriteMode = req.body.overwriteMode || 'true';
  let skipPaths = [];
  if (req.body.skipPaths) {
    try { skipPaths = JSON.parse(req.body.skipPaths); } catch {}
  }
  const rawRelPaths = req.body.relativePath;
  const relPaths = Array.isArray(rawRelPaths)
    ? rawRelPaths
    : (typeof rawRelPaths === 'string' ? [rawRelPaths] : []);

  const cleanupTemp = (files) => {
    for (const f of files || []) {
      try {
        if (f && f.path && fs.existsSync(f.path)) fs.unlinkSync(f.path);
      } catch {}
    }
  };

  try {
    fs.mkdirSync(destDir, { recursive: true });
    const uploaded = req.files || [];

    if (autoExtract && overwriteMode === 'ask') {
      const conflicts = [];
      for (const file of uploaded) {
        if (file.originalname.toLowerCase().endsWith('.zip')) {
          const zip = new AdmZip(file.path);
          conflicts.push(...getZipConflicts(zip, destDir));
        }
      }
      if (conflicts.length > 0) {
        cleanupTemp(uploaded);
        return res.json({ needsConfirm: true, conflicts: Array.from(new Set(conflicts)) });
      }
    }

    for (let i = 0; i < uploaded.length; i++) {
      const file = uploaded[i];
      if (autoExtract && file.originalname.toLowerCase().endsWith('.zip')) {
        const zip = new AdmZip(file.path);
        extractZipWithSkip(zip, destDir, skipPaths);
        if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
        continue;
      }

      const rel = (relPaths[i] || file.originalname || 'file').replace(/^\/+/, '');
      const targetFile = path.resolve(destDir, rel);
      if (!targetFile.startsWith(destDir + path.sep) && targetFile !== destDir) {
        cleanupTemp(uploaded);
        return res.status(400).json({ error: 'Path tujuan tidak valid' });
      }
      fs.mkdirSync(path.dirname(targetFile), { recursive: true });
      fs.copyFileSync(file.path, targetFile);
      if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
    }
    res.json({ success: true });
  } catch (err) {
    cleanupTemp(req.files);
    res.status(500).json({ error: err.message });
  }
});

router.post('/extract', (req, res) => {
  const { zipPath, destDir, overwrite, skipPaths } = req.body;
  try {
    const outDir = path.resolve(destDir || path.dirname(zipPath));
    const zip = new AdmZip(zipPath);
    if (overwrite === 'ask') {
      const conflicts = getZipConflicts(zip, outDir);
      if (conflicts.length > 0) {
        return res.json({ needsConfirm: true, conflicts: Array.from(new Set(conflicts)) });
      }
    }
    extractZipWithSkip(zip, outDir, skipPaths);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/compress', (req, res) => {
  const { targetPath, targetPaths, outputZip, destDir, zipName } = req.body || {};
  const isBatch = Array.isArray(targetPaths) && targetPaths.length > 0;
  const list = isBatch ? targetPaths : (targetPath ? [targetPath] : []);

  if (!list.length) {
    return res.status(400).json({ error: 'Pilih minimal satu berkas atau folder' });
  }

  try {
    const zip = new AdmZip();
    let addedCount = 0;

    for (const rawPath of list) {
      if (!rawPath) continue;
      const resolved = path.resolve(rawPath);
      if (!fs.existsSync(resolved)) continue;
      const stat = fs.statSync(resolved);
      if (stat.isDirectory()) {
        if (isBatch) {
          zip.addLocalFolder(resolved, path.basename(resolved));
        } else {
          zip.addLocalFolder(resolved);
        }
      } else {
        zip.addLocalFile(resolved);
      }
      addedCount++;
    }

    if (!addedCount) {
      return res.status(404).json({ error: 'Berkas atau folder tidak ditemukan' });
    }

    let finalZipPath;
    if (outputZip && String(outputZip).trim()) {
      finalZipPath = path.resolve(String(outputZip).trim());
    } else if (zipName && String(zipName).trim()) {
      const baseDir = path.resolve(destDir || path.dirname(path.resolve(list[0])));
      let safeName = path.basename(String(zipName).trim());
      if (!safeName.toLowerCase().endsWith('.zip')) safeName += '.zip';
      finalZipPath = path.join(baseDir, safeName);
    } else if (isBatch) {
      const baseDir = path.resolve(destDir || path.dirname(path.resolve(list[0])));
      const defaultName = list.length === 1 ? `${path.basename(list[0])}.zip` : 'arsip.zip';
      finalZipPath = path.join(baseDir, defaultName);
    } else {
      finalZipPath = `${path.resolve(list[0])}.zip`;
    }

    fs.mkdirSync(path.dirname(finalZipPath), { recursive: true });
    zip.writeZip(finalZipPath);
    res.json({ success: true, outputZip: finalZipPath });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/download', (req, res) => {
  const filePath = path.resolve(req.query.path || '');
  if (!fs.existsSync(filePath)) return res.status(404).send('Not found');
  res.download(filePath);
});

module.exports = router;
