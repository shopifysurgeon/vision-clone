/**
 * Compact Shopify and Horizon conventions for the build chat's prompt. A small local model
 * knows Liquid in general but not this theme's conventions, so the essentials are stated here.
 * Keep it short: every line costs context on every turn.
 */
export const SHOPIFY_GUIDE = `Shopify theme conventions (Online Store 2.0, Horizon):
Structure
- templates/*.json list sections ("sections": {id: {type, settings, blocks, block_order}}, "order": [ids]). To add a section to a page, add an entry and its id to "order". Section types are file names in sections/ without .liquid.
- Sections are .liquid files with markup, an optional {% stylesheet %} / {% javascript %}, and a {% schema %} JSON block: name, tag, class, settings, blocks, presets. Theme blocks are files in blocks/ (a leading underscore, like _card.liquid, means private to its parent). Sections accept them with {"type": "@theme"} and render them with {% content_for 'blocks' %}; a static block is {% content_for 'block', type: 'x', id: 'y' %}.
- Stock Horizon is available read-only through horizon_search and horizon_read. Before you write a new section, block or setting, look at how Horizon does the closest thing and follow its markup, schema and CSS variable conventions. The repo is what you edit; Horizon is the reference for style.
- Reuse before writing: a Horizon section/block/snippet nearly always exists. Prefer an existing section (hero, media-with-content, marquee, carousel) configured through its settings and blocks over new markup.
Schema and settings
- Setting types: text, richtext, textarea, url, image_picker, select, checkbox, range (needs min, max, step), color, color_scheme, font_picker, collection, product, video. Every setting has id, label and a sensible default; select needs options with value and label.
- Use the theme's own setting names for layout, spacing, colour scheme and padding (look at hero.liquid's schema), not new ones. Keep schema labels in plain English or t: keys that exist in locales/en.default.schema.json.
- Section settings become CSS through inline style variables (style="--gap: {{ section.settings.gap }}px") or the section's own {% stylesheet %}. Use the theme's CSS variables and the scheme classes (color-{{ section.settings.color_scheme }}) rather than hard-coded hex values; only use a literal value when the design needs one the theme lacks.
Liquid and markup
- Images: {{ image | image_url: width: 1600 | image_tag: loading: 'lazy', sizes: ..., alt: image.alt }}; hero/above-the-fold images use loading: 'eager' and fetchpriority: 'high'. Always provide alt text and a placeholder when the setting is empty ({{ 'hero-apparel-1' | placeholder_svg_tag }}).
- Text from settings is output as-is; user-controlled text in attributes needs | escape. Use {% render 'snippet', arg: value %}, never include. Translate fixed strings with {{ 'key' | t }}.
- Responsive: mobile first, breakpoints through the theme's existing media queries. Check headings use one h1 per page.
Content versus code
- Product photos, prices and titles live in the Shopify admin, not in the theme. Theme code can only reference them (product.featured_media, section.settings.image). Images a section or block shows are image_picker settings saved in the template JSON; the actual files are uploaded in the theme editor (the user does that).
- Never edit config/settings_data.json or templates the theme editor generated unless the task requires it; the editor owns them. A change to a templates/*.json file is normal when adding a section.
Quality
- Run \`shopify theme check\` after changes and fix what it reports for the files you touched. Keep the diff small: change only what the task needs, match the surrounding code style, no dead code.`;
