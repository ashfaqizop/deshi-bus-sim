// Applies database migrations and auth settings to the Supabase project via the Management API.
// Needs a personal access token: SUPABASE_ACCESS_TOKEN=sbp_... node tools/supabase-setup.mjs
// Safe to re-run: migrations are idempotent and only the listed auth fields are changed.
import { readFileSync, readdirSync } from 'node:fs';

const REF = process.env.SUPABASE_PROJECT_REF ?? 'ybqqjczfpllyirdybdoe';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
if (!TOKEN) { console.error('Set SUPABASE_ACCESS_TOKEN'); process.exit(1); }
const api = async (method, path, body) => {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}${path}`, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text}`);
  return text ? JSON.parse(text) : null;
};

// 1. Migrations (in filename order).
const dir = new URL('../supabase/migrations/', import.meta.url);
for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
  await api('POST', '/database/query', { query: readFileSync(new URL(f, dir), 'utf8') });
  console.log('✓ migration', f);
}

// 2. Auth: Bangla confirmation email carrying the 6-digit code the game asks for.
const confirmHtml = `
<div style="font-family:'Noto Sans Bengali',Arial,sans-serif;max-width:480px;margin:auto;padding:24px;background:#1a1020;color:#fff8e7;border-radius:12px">
  <div style="height:8px;background:repeating-linear-gradient(90deg,#ff2e63 0 14px,#ffd23f 14px 28px,#1fbf75 28px 42px,#08d9d6 42px 56px);border-radius:4px"></div>
  <h1 style="color:#ffd23f;margin:16px 0 4px">দেশী বাস সিম</h1>
  <p>স্বাগতম, চালক! আপনার অ্যাকাউন্ট যাচাই করতে গেমে এই কোডটি লিখুন:</p>
  <p style="font-size:34px;font-weight:bold;letter-spacing:8px;text-align:center;background:#2a1a33;padding:14px;border-radius:8px;color:#ffd23f">{{ .Token }}</p>
  <p style="font-size:13px;opacity:.75">আপনি অ্যাকাউন্ট না খুলে থাকলে এই ইমেইলটি উপেক্ষা করুন।</p>
</div>`;
await api('PATCH', '/config/auth', {
  password_min_length: 8,
  site_url: process.env.SITE_URL ?? 'http://localhost:5173',
  uri_allow_list: 'http://localhost:5173/**,tauri://localhost/**,http://tauri.localhost/**',
});
console.log('✓ password policy + redirect URLs');
// Custom email templates need a custom SMTP provider on the free tier (set CUSTOM_SMTP=1 once configured).
if (process.env.CUSTOM_SMTP) {
  await api('PATCH', '/config/auth', {
    mailer_subjects_confirmation: 'দেশী বাস সিম — আপনার যাচাই কোড',
    mailer_templates_confirmation_content: confirmHtml,
    mailer_otp_length: 6,
  });
  console.log('✓ Bangla confirmation email with 6-digit code');
} else {
  console.log('• skipped Bangla email template (needs custom SMTP)');
}

// 3. Verify.
const rows = await api('POST', '/database/query', { query: "select count(*)::int as n from information_schema.tables where table_schema='public' and table_name='profiles'" });
console.log('✓ profiles table present:', rows?.[0]?.n === 1);
