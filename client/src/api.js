const defaultApiUrl = import.meta.env.DEV ? 'http://localhost:5000/api' : '/api';
const API_URL = (import.meta.env.VITE_API_URL || defaultApiUrl).replace(/\/+$/, '');
export const API_ORIGIN = API_URL.replace(/\/api\/?$/, '');

export async function api(path, options = {}) {
  const token = localStorage.getItem('echotales-token');
  const headers = { ...options.headers };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (!(options.body instanceof FormData) && options.body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${API_URL}${path}`, { ...options, headers });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || `Request failed (${response.status})`);
  return data;
}

export function uploadDrama(formData, onProgress, path = '/dramas', method = 'POST') {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(method, `${API_URL}${path}`);
    const token = localStorage.getItem('echotales-token');
    if (token) request.setRequestHeader('Authorization', `Bearer ${token}`);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.min(90, Math.round((event.loaded / event.total) * 90)));
    };
    request.onload = () => {
      let data = {};
      try { data = JSON.parse(request.responseText); } catch { /* handled below */ }
      if (request.status >= 200 && request.status < 300) {
        onProgress(100);
        resolve(data);
      }
      else reject(new Error(data.message || `Upload failed (${request.status})`));
    };
    request.onerror = () => reject(new Error('Network error while uploading audio drama'));
    request.send(formData);
  });
}
