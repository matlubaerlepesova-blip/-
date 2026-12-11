const S = window.__stub;
export const FilesetResolver = { forVisionTasks: async () => ({}) };
export const FaceLandmarker = {
  async createFromOptions(fs, opts) {
    const d = opts.baseOptions.delegate;
    if (d === 'GPU' && S.failGpu) throw new Error('gpu unavailable');
    S.delegate = d;
    return { detectForVideo() { return S.nextResult || { faceBlendshapes: [], facialTransformationMatrixes: [] }; }, close() { S.closed = true; } };
  },
};
