
const apiUrl = (path: string): string => path;

async function authenticatedFetch(
    input: RequestInfo | URL,
    init: RequestInit = {}
): Promise<Response> {
    const token = localStorage.getItem('aidfast_token');
    const headers = new Headers(init.headers || {});

    if (token) {
        headers.set('Authorization', `Bearer ${token}`);
    }

    return fetch(input, { ...init, headers });
}

interface ApiResult<T> {
    success: boolean;
    message?: string;
    data: T;
    matched?: number;
}

function getSelectedPharmacyId(): string {
    const token = localStorage.getItem('aidfast_token');

    if (!token) {
        throw new Error('Please log in and select a pharmacy.');
    }

    try {
        const payload = token.split('.')[1]
            .replace(/-/g, '+')
            .replace(/_/g, '/');

        const decoded = JSON.parse(
            atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, '='))
        );

        if (!decoded.pharmacyId) {
            throw new Error('No selected pharmacy found.');
        }

        return String(decoded.pharmacyId);
    } catch {
        throw new Error('Unable to identify the selected pharmacy. Please log in again.');
    }
}

async function handleResponse<T>(response: Response): Promise<ApiResult<T>> {
    const result = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(result.message || 'Safety API request failed');
    }

    return result;
}

export async function runSafetyMatching(noticeId: string) {
    const pharmacyId = getSelectedPharmacyId();

    const response = await authenticatedFetch(
        apiUrl(
            `/api/v1/pharmacies/${pharmacyId}/safety-notices/${noticeId}/match`
        ),
        { method: 'POST' }
    );

    return handleResponse<unknown[]>(response);
}

export async function getSafetyMatches() {
    const pharmacyId = getSelectedPharmacyId();

    const response = await authenticatedFetch(
        apiUrl(`/api/v1/pharmacies/${pharmacyId}/safety-matches`)
    );

    return handleResponse<unknown[]>(response);
}
