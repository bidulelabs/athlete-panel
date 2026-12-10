export const themeStorageKey = 'athlete-panel-theme';

export const applySavedThemeScript = `try{var theme=localStorage.getItem('${themeStorageKey}');if(theme)document.documentElement.dataset.theme=theme}catch{}`;
