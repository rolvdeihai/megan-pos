// HTML email layout for program emails: 600px table layout, inline styles only
// (email clients ignore <style>), every value escaped by the caller.
import { appUrl, escapeHtml } from '@/lib/email-transport';

export type EmailBlock = { html: string; text: string };

export function paragraph(text: string): EmailBlock {
  return {
    html: `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#334155">${escapeHtml(text)}</p>`,
    text,
  };
}

export function heading(text: string): EmailBlock {
  return {
    html: `<h2 style="margin:22px 0 10px;font-size:17px;line-height:1.4;color:#0f172a">${escapeHtml(text)}</h2>`,
    text: `\n${text.toUpperCase()}`,
  };
}

export function button(label: string, href: string): EmailBlock {
  return {
    html: `<p style="margin:8px 0 18px"><a href="${escapeHtml(href)}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 18px;border-radius:10px">${escapeHtml(label)}</a></p>`,
    text: `${label}: ${href}`,
  };
}

export function card(title: string, lines: string[], href?: string | null): EmailBlock {
  const body = lines
    .filter(Boolean)
    .map((l) => `<div style="font-size:13px;line-height:1.5;color:#475569;margin-top:3px">${escapeHtml(l)}</div>`)
    .join('');
  const titleHtml = href
    ? `<a href="${escapeHtml(href)}" style="color:#1d4ed8;text-decoration:none;font-weight:600;font-size:15px">${escapeHtml(title)}</a>`
    : `<span style="font-weight:600;font-size:15px;color:#0f172a">${escapeHtml(title)}</span>`;
  return {
    html: `<div style="border:1px solid #e2e8f0;border-radius:12px;padding:12px 14px;margin:0 0 10px">${titleHtml}${body}</div>`,
    text: [`- ${title}`, ...lines.filter(Boolean).map((l) => `  ${l}`), href ? `  ${href}` : ''].filter(Boolean).join('\n'),
  };
}

export function quote(text: string): EmailBlock {
  return {
    html: `<div style="border-left:3px solid #2563eb;background:#f8fafc;padding:10px 14px;margin:0 0 14px;font-size:14px;line-height:1.6;color:#334155;white-space:pre-wrap">${escapeHtml(text)}</div>`,
    text: text.split('\n').map((l) => `> ${l}`).join('\n'),
  };
}

export function renderEmail(opts: {
  preheader?: string;
  greeting: string;
  blocks: EmailBlock[];
  unsubscribeToken?: string | null;
}): { htmlBody: string; textBody: string } {
  const base = appUrl();
  const footerLinks = [`<a href="${base}/dashboard/support" style="color:#64748b">Buka area anggota</a>`];
  const textFooter = [`Area anggota: ${base}/dashboard/support`];
  if (opts.unsubscribeToken) {
    const unsub = `${base}/api/program/unsubscribe?token=${encodeURIComponent(opts.unsubscribeToken)}`;
    footerLinks.push(`<a href="${unsub}" style="color:#64748b">Berhenti terima email harian</a>`);
    textFooter.push(`Berhenti terima email harian: ${unsub}`);
  }

  const htmlBody = `<!doctype html><html><body style="margin:0;padding:0;background:#f1f5f9">
<span style="display:none;max-height:0;overflow:hidden">${escapeHtml(opts.preheader || '')}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden;font-family:Arial,Helvetica,sans-serif">
<tr><td style="background:#0f172a;padding:18px 24px;color:#ffffff;font-size:15px;font-weight:700">JetNote · Full Support Program</td></tr>
<tr><td style="padding:24px">
<p style="margin:0 0 14px;font-size:15px;color:#0f172a">${escapeHtml(opts.greeting)}</p>
${opts.blocks.map((b) => b.html).join('\n')}
</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b">${footerLinks.join(' · ')}</td></tr>
</table></td></tr></table></body></html>`;

  const textBody = [opts.greeting, '', ...opts.blocks.map((b) => b.text), '', '--', ...textFooter].join('\n');
  return { htmlBody, textBody };
}
