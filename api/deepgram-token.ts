declare const process: { env: Record<string, string | undefined> };

interface DeepgramGrantResponse {
  access_token?: string;
  expires_in?: number;
  err_msg?: string;
  message?: string;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export async function GET(): Promise<Response> {
  const available = Boolean(process.env.DEEPGRAM_API_KEY?.trim());
  return jsonResponse({ available });
}

export async function POST(): Promise<Response> {
  const apiKey = process.env.DEEPGRAM_API_KEY?.trim();
  if (!apiKey) {
    return jsonResponse(
      {
        error: 'Deepgram not configured',
        code: 'unconfigured',
      },
      503
    );
  }

  try {
    const res = await fetch('https://api.deepgram.com/v1/auth/grant', {
      method: 'POST',
      headers: {
        Authorization: `Token ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ttl_seconds: 60 }),
    });

    const data = (await res.json().catch(() => ({}))) as DeepgramGrantResponse;

    if (!res.ok || !data.access_token) {
      if (res.status === 403 || res.status === 401) {
        return jsonResponse(
          {
            error:
              'Deepgram API key needs Member role to mint temporary tokens.',
            code: 'insufficient_permissions',
          },
          res.status
        );
      }

      return jsonResponse(
        {
          error:
            data.err_msg ||
            data.message ||
            `Deepgram token grant failed (HTTP ${res.status}).`,
          code: 'grant_failed',
        },
        502
      );
    }

    return jsonResponse({
      token: data.access_token,
      expiresIn: typeof data.expires_in === 'number' ? data.expires_in : 60,
      subprotocol: 'bearer',
    });
  } catch (err) {
    return jsonResponse(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Could not reach Deepgram auth endpoint.',
        code: 'grant_failed',
      },
      502
    );
  }
}
