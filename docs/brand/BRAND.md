# SAKH brand guidelines

The rules for everything customers see from SAKH outside the app: the marketing website (`apps/site`), documents, ads and social media. The app's own screens follow shadcn/ui and are not covered here.

The same rules with pictures: [`SAKH-brand-guidelines.pdf`](SAKH-brand-guidelines.pdf). Logo files: [`logo/`](logo/).

## 1. The idea

**साख (saakh)** means reputation, credibility, trust and credit in business.

The logo is a red account book (bahi-khata), cut into **two equal sides by an S**: money in and money out. When both sides agree, people trust you.

## 2. The logo

| Version | File in `logo/` | Use it |
|---|---|---|
| Horizontal | `sakh-horizontal-*` | First choice: header, documents, invoices |
| Stacked | `sakh-stacked-*` | Square or narrow places |
| Symbol | `sakh-symbol-*` | Where the name is already nearby, profile pictures |
| Small symbol | `sakh-symbol-small.svg`, `sakh-favicon-32.png` | Below 32 px: the cut is wider, so it stays open |
| App icon | `sakh-app-icon.*` | Phone home screens, social profiles |
| Name only | `sakh-wordmark-color.svg` | When the symbol is shown separately, large |

- `color` on white or a light grey. `white` on red, dark or a photo. `black` for one-colour printing and on marigold.
- The white files have a slightly wider cut, because white looks heavier on a dark colour. Don't recolour the red file to white.
- **Clear space:** keep a quarter of the symbol's height free on every side.
- **Smallest size:** horizontal 20 px or 6 mm high; symbol 32 px or 8 mm; small symbol 16 px.

**Never** stretch, turn, recolour, outline or shade the logo, put it on a busy picture, move its parts, or type the name in a font instead of using the file.

## 3. Colours

| Name | HEX | RGB | CMYK (start value) | Use |
|---|---|---|---|---|
| Khata red | `#AB1F2B` | 171 31 43 | 0 82 75 33 | The brand: logo, main button, top and closing band |
| Dark red | `#8A1620` | 138 22 32 | 0 84 77 46 | Button under the mouse, big symbol on red |
| Ink | `#1A1C22` | 26 28 34 | 24 18 0 87 | Text, the name in the logo |
| Soft | `#585D69` | 88 93 105 | 16 11 0 59 | Second text |
| Line | `#DFE2E7` | 223 226 231 | 3 2 0 9 | Thin lines |
| Mist | `#F4F5F7` | 244 245 247 | 1 1 0 3 | Quiet background |
| Paper | `#FFFFFF` | 255 255 255 | 0 0 0 0 | Page background |

Each part of the product has one colour, the same everywhere:

| Part | Colour | HEX | Text on it |
|---|---|---|---|
| Sales (also the price calculator) | Marigold | `#F7B733` | Ink |
| Stock | Indigo | `#2B2F86` | White |
| Production | Leaf | `#14613A` | White |
| Payments | Rose | `#F9CFC9` | Ink |
| Purchase | Sky | `#BFE0EE` | Ink |
| Customers | Lilac | `#D9CFF3` | Ink |

- Red is SAKH itself. It is never the colour of a product part.
- Don't use a part's colour for something else, and don't add new colours.
- Text needs a contrast of at least 4.5 : 1. Every pair above has 6 : 1 or more.
- CMYK values are calculated. Ask the printer for a proof before a large print.

In code, use the names from `apps/site/src/styles/site.css` (`bg-khata`, `text-soft`, `tone-marigold` …), never a HEX value in a page.

## 4. Type

**Geist** for everything (SIL Open Font License, free for business use). Backup: the system's sans-serif.

| Use | Class | Weight |
|---|---|---|
| Page title | `page-title` | 620, tight |
| Section title | `big-title`, `section-title` | 620, tight |
| Introduction | `lead` | 400, Soft |
| Text | body, 17 px | 400 |
| Buttons, labels | `button` | 550 |

Sentence case, never all capitals. The name is always written **SAKH**.

## 5. Layout

- White page, red band at the top of the home and contact pages, red band at the end.
- **Big symbol:** on a red band only, in Dark red, very large and cut off by the edge. Once per page, never behind small text.
- Corners: buttons 10 px, screens 14 px, coloured blocks 24 px.
- One red button in a group. The second one is outlined.
- Pictures are real screens of the app with a made-up company. Never a customer's data, never stock photos.
- Movement explains something, plays once, and stops for people who switched animations off.

## 6. Words

Write as you would speak to a shop owner.

- Short sentences and everyday words: "bill", "stock", "who owes you". Not "solution", "seamless", "leverage".
- Say what it does, not how good it is.
- Be open about what is not included and what is not refunded.
- A button says what happens: "Start free", "Ask on WhatsApp".
- Main line: **Your whole business in one book.**
- Prices always come from the app's price list, with "plus GST".

## 7. Before you publish

- [ ] The right logo file, with its clear space
- [ ] Only the colours above, each in its own role
- [ ] Geist, sentence case, SAKH in capitals
- [ ] Plain words, one main button
- [ ] Looks right at 320 px wide

## 8. Still open

- **Trademark search** for the name and the logo, by a professional, before launch. S-shaped logos are common.
- The app's own icon and sidebar mark are unchanged; the owner asked for the website only (2026-12-30).

To change the PDF, edit [`guidelines.html`](guidelines.html), open it in Chrome and print it to PDF (A4 landscape, background graphics on).
