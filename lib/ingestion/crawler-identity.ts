/** Keep the bot product token stable for providers' robots.txt rules. */
export const BOT_INFO_URL = 'https://camp.fit/bot';
const product = 'CampFitBot/1.0';
export const CAMPFIT_FETCH_USER_AGENT = `${product} (+${BOT_INFO_URL})`;
export const RENDER_USER_AGENT = `Mozilla/5.0 (compatible; ${product}; +${BOT_INFO_URL})`;
