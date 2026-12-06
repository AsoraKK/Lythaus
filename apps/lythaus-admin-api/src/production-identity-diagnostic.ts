import { handleSubjectDiagnostic } from './solo-recovery/subject-diagnostic.ts';

export default {
  fetch(request: Request, env: Parameters<typeof handleSubjectDiagnostic>[1]): Promise<Response> {
    return handleSubjectDiagnostic(request, env);
  },
};
