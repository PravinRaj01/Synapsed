// Set the theme before first paint so a dark-mode user never sees a white flash.
// A separate file (not inline in index.html) so the content security policy can forbid inline scripts.
try {
  var stored = JSON.parse(localStorage.getItem('synapsed-theme') || 'null')
  var mode = stored && stored.state && stored.state.theme
  if (!mode) mode = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  document.documentElement.dataset.theme = mode
} catch (e) {}
