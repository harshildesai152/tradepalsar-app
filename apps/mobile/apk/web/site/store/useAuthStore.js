import { accessToken } from "../../api.js";

/* The website keeps the access token here. In the app api.js has it. */
export const useAuthStore = { getState: () => ({ accessToken: accessToken() }) };
