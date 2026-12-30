import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { createLogger } from '@/lib/core/logger';

const logger = createLogger('vercel-worker-proxy');

/**
 * Shared secret validation middleware.
 * Extracts the shared secret from the x-worker-secret header.
 */
function validateSecret(request: NextRequest): { valid: boolean; secret?: string } {
  const secret = request.headers.get('x-worker-secret');
  const expected = process.env.WORKER_SHARED_SECRET;

  if (!expected) {
    logger.error('WORKER_SHARED_SECRET not configured on Vercel');
    return { valid: false };
  }

  if (secret !== expected) {
    logger.warn('Invalid worker secret provided');
    return { valid: false };
  }

  return { valid: true, secret };
}

/**
 * Proxy handler for worker API routes.
 * Forwards requests to the worker service with authentication.
 * The shared secret is forwarded via the X-Worker-Secret header to the worker.
 */
async function proxyToWorker(
  request: NextRequest,
  endpoint: string,
  init: RequestInit = {}
): Promise<NextResponse> {
  const { valid, secret } = validateSecret(request);

  if (!valid) {
    return NextResponse.json(
      { error: { code: 'AUTHENTICATION', message: 'Invalid or missing shared secret' } },
      { status: 401 }
    );
  }

  // Build the target URL
  const workerBase = process.env.WORKER_BASE_URL;
  if (!workerBase) {
    return NextResponse.json(
      { error: { code: 'INTERNAL', message: 'Worker base URL not configured' } },
      { status: 500 }
    );
  }

  const targetUrl = new URL(`${workerBase}/api${endpoint}`);

  // Prepare the forward request - forward the secret header so the worker can validate
  const forwardHeaders = new Headers(request.headers);
  // Keep the x-worker-secret header for the worker to validate

  // Prepare the forward request
  const forwardInit: RequestInit = {
    method: request.method,
    headers: forwardHeaders,
    body: request.body,
    ...init,
  };

  try {
    const response = await fetch(targetUrl.toString(), forwardInit);
    
    // Return the response with appropriate status and headers
    const responseBody = await response.json();
    const status = response.status;
    
    // Don't leak the worker secret in responses
    const headers = new Headers(response.headers);
    // Don't forward back the x-worker-secret to the browser
    headers.delete('x-worker-secret');
    
    return NextResponse.json(responseBody, {
      status,
      headers,
    });
  } catch (error: any) {
    logger.error('Failed to proxy request to worker', { error: error.message, endpoint });
    return NextResponse.json(
      { error: { code: 'INTERNAL', message: 'Worker service unavailable' } },
      { status: 503 }
    );
  }
}

// POST /api/worker/analyze
export async function POST(request: NextRequest) {
  return proxyToWorker(request, '/analyze', {
    body: await request.json(),
  });
}

// GET /api/worker/downloads
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const status = searchParams.get('status');
  
  let endpoint = '/downloads';
  if (status) {
    endpoint += `?status=${status}`;
  }
  
  return proxyToWorker(request, endpoint);
}

// GET /api/worker/downloads/[taskId]
export async function GET_TASK(
  request: NextRequest,
  { params }: { params: { taskId: string } }
) {
  return proxyToWorker(request, `/downloads/${params.taskId}`);
}

// POST /api/worker/downloads
export async function POST_DOWNLOAD(
  request: NextRequest
) {
  return proxyToWorker(request, '/downloads', {
    body: await request.json(),
  });
}

// POST /api/worker/downloads/[taskId]/cancel
export async function POST_CANCEL(
  request: NextRequest,
  { params }: { params: { taskId: string } }
) {
  return proxyToWorker(request, `/downloads/${params.taskId}/cancel`, {
    method: 'POST',
  });
}

// POST /api/worker/downloads/[taskId]/retry
export async function POST_RETRY(
  request: NextRequest,
  { params }: { params: { taskId: string } }
) {
  return proxyToWorker(request, `/downloads/${params.taskId}/retry`, {
    method: 'POST',
  });
}

// GET /api/worker/health
export async function GET_HEALTH(request: NextRequest) {
  return proxyToWorker(request, '/health');
}