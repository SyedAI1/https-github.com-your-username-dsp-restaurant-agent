function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildIncomingTwiml(publicHost: string, greeting: string): string {
  const url = `wss://${publicHost}/voice/relay`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <ConversationRelay url="${escapeXml(url)}" welcomeGreeting="${escapeXml(greeting)}" />
  </Connect>
</Response>`;
}

export function buildRejectTwiml(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say>Sorry, this number isn't set up yet. Goodbye.</Say>
  <Hangup/>
</Response>`;
}
