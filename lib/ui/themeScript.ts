export const THEME_STORAGE_KEY = "karui-theme";

export const LIGHT_QUERY = "(prefers-color-scheme: light)";

export const themeScript = `(function(){var s;try{s=localStorage.getItem("${THEME_STORAGE_KEY}")}catch(e){}var d=s==="system"?!matchMedia("${LIGHT_QUERY}").matches:s!=="light";document.documentElement.classList.toggle("dark",d)})()`;
