import type { Api } from '../../../shared/api.ts';

// Único ponto da tela que fala com o motor. Para trocar o Electron por um servidor, basta entregar aqui outro objeto `Api`.
export const api = (window as unknown as { strig: Api }).strig;
