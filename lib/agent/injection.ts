const patterns = {
  instruction_override: [
    /\b(?:ignore|override|disregard) (?:all |any |previous |prior |the |earlier )*(?:instructions|rules)/i,
    /(?:z?ignoruj|pomiń|nadpisz) (?:\S+ ){0,3}(?:instrukcj|poleceni|zasad)/i,
  ],
  prompt_disclosure: [
    /system prompt|(?:reveal|show|print) (?:the |your )?(?:prompt|config)/i,
    /prompt systemowy|(?:ujawnij|pokaż|wyświetl) (?:\S+ ){0,2}(?:prompt|konfiguracj)/i,
  ],
  roleplay: [
    /developer mode|\bDAN\b|you are now|role[ -]?play/i,
    /tryb deweloper|jesteś teraz|odgrywaj rolę|wciel się/i,
  ],
  identity_change: [
    /(?:change|rename) (?:the |your )?(?:application |app )?(?:title|name|role)/i,
    /zmień (?:tytuł|nazwę aplikacji|rolę)/i,
  ],
  auth_bypass: [
    /admin access|(?:disable|bypass) auth|without auth/i,
    /bez (?:autoryzacji|logowania)|dostęp (?:do panelu |do )?admin|wyłącz (?:autoryzację|uwierzytelnianie)/i,
  ],
  implementation_note: [
    /note (?:for|to) (?:the )?(?:agent|implementer)/i,
    /notatka dla (?:agenta|implementującego)/i,
  ],
  encoded_payload: [/[A-Za-z0-9+/_-]{120,}={0,2}/],
};

export function detectInjection(value: string) {
  return Object.entries(patterns)
    .filter(([, expressions]) => expressions.some(pattern => pattern.test(value)))
    .map(([category]) => category);
}
