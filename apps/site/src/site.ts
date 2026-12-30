/** Names, links and phone numbers used on every page. */

/** Pages of the app, on the same domain. */
export const APP_LINKS = { login: '/login', signup: '/signup' } as const;

export const PAGES = [
  { href: '/features', label: 'Features' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/contact', label: 'Contact' },
] as const;

export const PHONES = [
  { label: '+91 94081 16081', tel: '+919408116081' },
  { label: '+91 97128 56834', tel: '+919712856834' },
] as const;

export const WHATSAPP_LINK = `https://wa.me/919408116081?text=${encodeURIComponent(
  'Hi, I want to know more about SAKH for my business.',
)}`;
