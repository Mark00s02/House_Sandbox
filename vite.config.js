import basicSsl from '@vitejs/plugin-basic-ssl';
import { signal } from './server/signal.js';
import { state } from './server/state.js';
import { chat } from './server/chat.js';

// HTTPS (self-signed) so phones on the network may use camera/mic for the call; browsers block them on plain http.
// Mounts the call's signaling relay, the shared roommate state and character chat on both `vite` (dev) and `vite preview` (served build).
const mount = (server) => { server.middlewares.use(signal); server.middlewares.use(state); server.middlewares.use(chat); };
export default {
  plugins: [
    basicSsl(),
    { name: 'shared-house', configureServer: mount, configurePreviewServer: mount },
  ],
  server: { watch: { ignored: ['**/server/data/**'] } },
};
