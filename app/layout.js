import '@fontsource-variable/anek-telugu/wdth.css';
import './globals.css';
import { config } from '@/gram.config.js';

export const metadata = { title: `${config.helpline} demo`, robots: { index: false } };
export const viewport = { width: 'device-width', initialScale: 1, themeColor: '#1d2f6f' };
export default ({ children }) => <html lang="en"><body>{children}</body></html>;
