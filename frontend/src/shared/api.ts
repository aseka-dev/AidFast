
// Backend origin only; endpoint paths retain their existing /api contracts.
export const API_BASE = (import.meta.env.VITE_API_URL || '')
    .trim()
    .replace(/\/+$/, '');

// Builds the API URL.
export const apiUrl = (path: string): string => {
    const normalizedPath = path.startsWith('/')
        ? path
        : `/${path}`;

    return `${API_BASE}${normalizedPath}`;
};

// Sends requests with JWT Bearer authentication.
export const authenticatedFetch = (
    input: string,
    init: RequestInit = {},
    authToken?: string | null
): Promise<Response> => {
    const headers = new Headers(init.headers);

    const token =
        authToken === undefined
            ? localStorage.getItem('aidfast_token')
            : authToken;

    if (token) {
        headers.set('Authorization', `Bearer ${token}`);
    } else {
        headers.delete('Authorization');
    }

    return fetch(input, {
        ...init,
        credentials: 'omit',
        headers
    });
};
