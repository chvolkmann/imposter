export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  // Everything is live, per-player state, so there is nothing useful to render on the server.
  ssr: false,
  devtools: { enabled: false },
  // Same place as the database (Frankfurt), because every action talks to it several times.
  nitro: { vercel: { functions: { regions: ['fra1'] } } },
  css: [
    '@fontsource/bowlby-one/400.css',
    '@fontsource-variable/figtree/index.css',
    '~/assets/main.css',
  ],
  app: {
    head: {
      title: 'Imposter',
      htmlAttrs: { lang: 'en' },
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
        { name: 'description', content: 'Everyone knows the word. Except the spy. A party game for phones.' },
        { name: 'theme-color', content: '#f1f3f7' },
      ],
      link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
    },
  },
})
