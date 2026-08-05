(function bootTheme() {
  var root = document.documentElement;

  try {
    var theme = localStorage.getItem('knjudge.theme');
    if (theme === 'light' || theme === 'dark') {
      root.setAttribute('data-theme', theme);
      root.style.colorScheme = theme;
    } else {
      root.removeAttribute('data-theme');
    }
  } catch (error) {
  }

  try {
    var locale = localStorage.getItem('knjudge.locale');
    if (locale === 'en') {
      root.setAttribute('lang', 'en');
      root.setAttribute('dir', 'ltr');
    } else if (locale === 'fa') {
      root.setAttribute('lang', 'fa');
      root.setAttribute('dir', 'rtl');
    } else if (!locale && /^fa\b/i.test(navigator.language || '')) {
      root.setAttribute('lang', 'fa');
      root.setAttribute('dir', 'rtl');
    }
  } catch (error) {
  }
})();
