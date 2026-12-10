// Optional email. Does nothing unless IC_SMTP_HOST is set, so the site works without it.
// Sending needs the optional "nodemailer" package (installed by npm install unless it was skipped).
export const outbox = [];                                  // filled instead of sending when IC_MAIL_OUTBOX=1 (tests)

export const configured = () => Boolean(process.env.IC_SMTP_HOST);

let transport;
export function send(to, subject, text) {
  if (!to) return false;
  if (process.env.IC_MAIL_OUTBOX === '1') { outbox.push({ to, subject, text }); return true; }
  if (!configured()) return false;
  (async () => {                                           // fire and forget: email trouble never breaks a page
    try {
      const { default: nodemailer } = await import('nodemailer');
      transport ??= nodemailer.createTransport({
        host: process.env.IC_SMTP_HOST, port: Number(process.env.IC_SMTP_PORT ?? 587),
        secure: process.env.IC_SMTP_SSL === '1',
        auth: process.env.IC_SMTP_USER ? { user: process.env.IC_SMTP_USER, pass: process.env.IC_SMTP_PASS ?? '' } : undefined,
      });
      await transport.sendMail({ from: process.env.IC_SMTP_FROM || process.env.IC_SMTP_USER, to, subject, text });
    } catch (err) { console.error(`Could not send email to ${to}: ${err.message}`); }
  })();
  return true;
}
