import { slotMinutes } from "./calendar";
import { config } from "./config";
import { meetingZone } from "./zone";

const resendUrl = "https://api.resend.com/emails";
const defaultSender = "onboarding@resend.dev";
const calendarContentType = "text/calendar; charset=utf-8; method=PUBLISH";

export interface MeetingMail {
  id: string;
  name: string;
  email: string;
  company: string;
  slotStart: number;
  note: string;
}

interface Message {
  to: string[];
  cc?: string[];
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  attachments?: { filename: string; content: string; contentType: string }[];
  idempotencyKey?: string;
}

const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" };

export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => entities[character]);
}

function icsDate(time: number) {
  return new Date(time).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function icsText(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

// RFC 5545 limits lines to 75 octets. Continuation lines start with one space.
function foldLine(line: string) {
  const parts: string[] = [];
  let current = "";
  let bytes = 0;
  for (const character of line) {
    const size = Buffer.byteLength(character);
    if (bytes + size > (parts.length ? 74 : 75)) {
      parts.push(current);
      current = "";
      bytes = 0;
    }
    current += character;
    bytes += size;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

export function buildIcs(meeting: Pick<MeetingMail, "id" | "slotStart">, now = Date.now()) {
  const { MEETING_LINK: link, PUBLIC_BASE_URL: baseUrl } = config();
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Bartosz Paszkowski//agent rekrutacyjny//PL",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${meeting.id}@${new URL(baseUrl).hostname}`,
    `DTSTAMP:${icsDate(now)}`,
    `DTSTART:${icsDate(meeting.slotStart)}`,
    `DTEND:${icsDate(meeting.slotStart + slotMinutes * 60_000)}`,
    "SUMMARY:Rozmowa z Bartoszem Paszkowskim",
    ...(link ? [`LOCATION:${icsText(link)}`, `URL:${icsText(link)}`] : []),
    "STATUS:CONFIRMED",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

function formatSlot(time: number, locale: "pl-PL" | "en-GB") {
  return new Intl.DateTimeFormat(locale, { timeZone: meetingZone, dateStyle: "full", timeStyle: "short" }).format(time);
}

function paragraphs(lines: string[]) {
  return lines.map(line => `<p>${escapeHtml(line)}</p>`).join("");
}

async function sendMail(message: Message) {
  const { RESEND_API_KEY: apiKey, MAIL_FROM: from } = config();
  if (!apiKey) {
    console.info(JSON.stringify({ level: "info", event: "mail_not_configured", recipients: message.to.length }));
    return;
  }
  const response = await fetch(resendUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(message.idempotencyKey ? { "Idempotency-Key": message.idempotencyKey } : {}),
    },
    body: JSON.stringify({
      from: from ?? defaultSender,
      to: message.to,
      cc: message.cc,
      reply_to: message.replyTo,
      subject: message.subject,
      html: message.html,
      text: message.text,
      attachments: message.attachments?.map(file => ({
        filename: file.filename,
        content: file.content,
        content_type: file.contentType,
      })),
    }),
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) {
    throw new Error(`Resend returned ${response.status}`);
  }
}

// Sends the new request to Bartosz. Failures are logged because the request is already stored.
export async function notifyMeetingRequest(meeting: MeetingMail) {
  const { NOTIFY_EMAIL: owner, PUBLIC_BASE_URL: baseUrl } = config();
  if (!owner) {
    console.info(JSON.stringify({ level: "info", event: "mail_no_recipient" }));
    return;
  }
  const adminUrl = new URL("/admin", baseUrl).href;
  const fields = [
    ["Imię i nazwisko", meeting.name],
    ["E-mail", meeting.email],
    ["Firma", meeting.company],
    ["Termin", formatSlot(meeting.slotStart, "pl-PL")],
    ["Notatka", meeting.note || "—"],
  ];
  const rows = fields.map(([label, value]) =>
    `<tr><th align="left">${escapeHtml(label)}</th><td>${escapeHtml(value).replace(/\n/g, "<br>")}</td></tr>`);
  try {
    await sendMail({
      to: [owner],
      replyTo: meeting.email,
      subject: `Nowa prośba o rozmowę — ${meeting.name}`,
      html: `${paragraphs(["Nowa prośba o rozmowę z agenta rekrutacyjnego."])}<table>${rows.join("")}</table>` +
        `<p><a href="${escapeHtml(adminUrl)}">Otwórz panel</a></p>`,
      text: [...fields.map(([label, value]) => `${label}: ${value}`), `Panel: ${adminUrl}`].join("\n"),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown";
    console.error(JSON.stringify({ level: "error", event: "mail_failed", kind: "meeting_request", reason }));
  }
}

export async function sendMeetingConfirmation(meeting: MeetingMail) {
  const { MEETING_LINK: link, NOTIFY_EMAIL: owner } = config();
  const when = [formatSlot(meeting.slotStart, "pl-PL"), formatSlot(meeting.slotStart, "en-GB")];
  const lines = [
    `Cześć ${meeting.name}, Bartosz potwierdził rozmowę: ${when[0]} (${meetingZone}), ${slotMinutes} minut.`,
    `Hi ${meeting.name}, Bartosz has confirmed the call: ${when[1]} (${meetingZone}), ${slotMinutes} minutes.`,
    "Zaproszenie do kalendarza jest w załączniku. / The calendar invitation is attached.",
  ];
  await sendMail({
    to: [meeting.email],
    cc: owner ? [owner] : undefined,
    subject: "Rozmowa z Bartoszem Paszkowskim / Call with Bartosz Paszkowski",
    html: paragraphs(lines) + (link ? `<p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>` : ""),
    text: [...lines, ...(link ? [link] : [])].join("\n\n"),
    attachments: [{
      filename: "rozmowa.ics",
      content: Buffer.from(buildIcs(meeting)).toString("base64"),
      contentType: calendarContentType,
    }],
    idempotencyKey: `meeting-confirmed-${meeting.id}`,
  });
}

export async function sendMeetingRejection(meeting: MeetingMail) {
  const lines = [
    `Cześć ${meeting.name}, dziękuję za zainteresowanie. Wybrany termin nie jest już możliwy.`
      + " Napisz proszę do Bartosza bezpośrednio, aby ustalić inny.",
    `Hi ${meeting.name}, thank you for your interest. The selected time is no longer possible.`
      + " Please write to Bartosz directly to agree another one.",
  ];
  await sendMail({
    to: [meeting.email],
    subject: "Rozmowa z Bartoszem Paszkowskim / Call with Bartosz Paszkowski",
    html: paragraphs(lines),
    text: lines.join("\n\n"),
    idempotencyKey: `meeting-rejected-${meeting.id}`,
  });
}
