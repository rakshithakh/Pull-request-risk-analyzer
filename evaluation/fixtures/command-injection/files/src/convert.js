import { exec } from 'node:child_process';

export function convertImage(req, res) {
  const file = req.query.file;
  exec(`convert ${file} output.png`, (err) => {
    if (err) return res.status(500).send('failed');
    res.send('ok');
  });
}
