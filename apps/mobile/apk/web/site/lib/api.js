import { api } from "../../api.js";

/* What the website's lib/api.js offers its pages, on top of the app's own requests (../../api.js): the same server and addresses, with the
   login of the app. A failed request throws an error with .status and a message that can be shown, as there. */
const query = (params) => {
  const q = new URLSearchParams(Object.entries(params || {}).filter(([, v]) => v !== undefined && v !== null)).toString();
  return q && `?${q}`;
};
const ask = (method, url, body, { params, responseType } = {}) => api.request(method, url + query(params), body, responseType === "blob");

export const apiClient = {
  get: async (url, options) => ({ data: await ask("GET", url, undefined, options) }),
  post: async (url, body, options) => ({ data: await ask("POST", url, body, options) }),
  put: async (url, body, options) => ({ data: await ask("PUT", url, body, options) }),
  delete: async (url, options) => ({ data: await ask("DELETE", url, options?.data, options) }),
};

export const apiRequest = (url, { method = "GET", body, ...options } = {}) => ask(method, url, body, options);
export const apiGet = (url, options) => apiRequest(url, options);
export const apiPost = (url, body, options) => apiRequest(url, { ...options, method: "POST", body });
