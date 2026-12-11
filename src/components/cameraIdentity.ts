type CameraIdentity = { name?: string | null; code: string };

export const cameraName = (camera: CameraIdentity) => camera.name?.trim() || camera.code.trim();
export const cameraCode = (camera: CameraIdentity) => cameraName(camera).toLowerCase() === camera.code.trim().toLowerCase() ? '' : camera.code.trim();
