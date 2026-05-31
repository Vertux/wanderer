import type { Trail } from "$lib/models/trail";
import { handleError } from "$lib/util/api_util";
import { env as envPub } from "$env/dynamic/public";
import { json, type RequestEvent } from "@sveltejs/kit";

/**
 * @swagger
 * /api/v1/trail/form/{id}:
 *   post:
 *     summary: Update trail with file upload
 *     description: Updates a trail with file upload (GPX/photos) and date normalization
 *     tags:
 *       - Trails
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             $ref: '#/components/schemas/TrailUpdateInput'
 *     responses:
 *       200:
 *         description: Trail updated
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Trail'
 *       400:
 *         description: Bad Request
 *       404:
 *         description: Not Found
 *       500:
 *         description: Internal Server Error
 */
export async function POST(event: RequestEvent) {
    try {
        const id = event.params.id;
        if (!id) {
            return json({ message: "missing id" }, { status: 400 });
        }

        const contentType = event.request.headers.get("content-type");
        if (!contentType) {
            return json({ message: "missing content-type" }, { status: 400 });
        }

        // Stream the multipart body straight to PocketBase instead of buffering
        // it in Node via event.request.formData(). Buffering forces two full
        // uploads through the user's connection (browser->Node, then Node->PB
        // re-encoded by the SDK) and a heap spike per photo - which is what
        // causes the reverse-proxy 502 on multi-image saves.
        const pbBase = envPub.PUBLIC_POCKETBASE_URL;
        const upstreamURL = new URL(`${pbBase}/api/collections/trails/records/${encodeURIComponent(id)}`);
        event.url.searchParams.forEach((v, k) => upstreamURL.searchParams.append(k, v));

        const headers: Record<string, string> = { "content-type": contentType };
        const token = event.locals.pb?.authStore?.token;
        if (token) {
            headers["authorization"] = `Bearer ${token}`;
        }

        const upstream = await fetch(upstreamURL, {
            method: "PATCH",
            headers,
            body: event.request.body,
            // @ts-expect-error Node's fetch requires duplex: 'half' for streamed request bodies
            duplex: "half",
        });

        const text = await upstream.text();
        if (!upstream.ok) {
            return new Response(text, {
                status: upstream.status,
                headers: {
                    "content-type": upstream.headers.get("content-type") ?? "application/json",
                },
            });
        }

        const r = JSON.parse(text) as Trail;
        enrichRecord(r);
        return json(r);
    } catch (e) {
        return handleError(e);
    }
}


function enrichRecord(r: Trail) {
    r.date = r.date?.substring(0, 10) ?? "";
    for (const log of r.expand?.summit_logs_via_trail ?? []) {
        log.date = log.date.substring(0, 10);
    }
}
