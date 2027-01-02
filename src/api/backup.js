import apiClient from './client';

export const backupApi = {
  exportPack: (settings = {}) => apiClient.get('/backup/export', { params: settings, responseType: 'blob' }),
  importPack: (file) => {
    const formData = new FormData();
    formData.append('file', file, file.name);
    return apiClient.post('/backup/import', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
};

export default backupApi;
