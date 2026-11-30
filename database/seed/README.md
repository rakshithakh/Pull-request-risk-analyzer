# Seed data

There is no SQL seed file on purpose. The demo data is produced by running the three built-in sample pull
requests through the real analysis pipeline, so it always matches the current code:

```bash
cd backend
npm run seed
```

The analyses are labelled **DEMO** everywhere (database column `mode = 'demo'`, a badge in the dashboard, and a note
in every report). The scanners run for real on the sample code. Only the AI steps are scripted.
