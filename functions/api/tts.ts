import { onRequest as edgeTtsHandler } from './tts/edge';
import { PagesContext, guardEdgePostMethod } from '../_lib/edgeHelpers';

export async function onRequest(context: PagesContext): Promise<Response> {
  const methodResponse = guardEdgePostMethod(context.request, context.env);
  if (methodResponse) return methodResponse;
  return edgeTtsHandler(context);
}
