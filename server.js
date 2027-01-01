import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import multer from "multer";
import OpenAI from "openai";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

/* =========================
   SUPABASE
========================= */

const supabaseAdmin = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

const COMMUNITY_BUCKET =
    "community-uploads";

const MEDIA_BUCKET =
    "young-prince-media";

const STORY_COVERS_FOLDER =
    "story-covers";

const STORIES_BUCKET =
    "young-prince-stories";

/* =========================
   SUPABASE STORAGE HELPERS
========================= */

async function uploadToCommunityStorage(
    filePath,
    storagePath,
    contentType
) {
    const fileBuffer =
        await fs.promises.readFile(filePath);

    const { error } =
        await supabaseAdmin.storage
            .from(COMMUNITY_BUCKET)
            .upload(
                storagePath,
                fileBuffer,
                {
                    contentType,
                    upsert: true
                }
            );

    if (error) {
        throw error;
    }
}

async function uploadJsonToCommunityStorage(
    storagePath,
    data
) {
    const { error } =
        await supabaseAdmin.storage
            .from(COMMUNITY_BUCKET)
            .upload(
                storagePath,
                JSON.stringify(
                    data,
                    null,
                    2
                ),
                {
                    contentType:
                        "application/json",
                    upsert: true
                }
            );

    if (error) {
        throw error;
    }
}

async function uploadJsonToStoriesStorage(
    storagePath,
    data
) {
    const { error } =
        await supabaseAdmin.storage
            .from(STORIES_BUCKET)
            .upload(
                storagePath,
                JSON.stringify(
                    data,
                    null,
                    2
                ),
                {
                    contentType: "application/json",
                    upsert: true
                }
            );

    if (error) {
        throw error;
    }
}

async function getStoriesCatalogue() {

    const { data, error } =
        await supabaseAdmin.storage
            .from(STORIES_BUCKET)
            .download("stories.json");

    if (error) {
        if (error.message?.includes("not found")) {
            return [];
        }

        throw error;
    }

    const text =
        await data.text();

    return JSON.parse(text);
}

async function getUploadMetadata(id) {

    const uploadId =
        path.basename(
            String(id)
        );

    const {
        data: metadataFile,
        error: metadataError
    } =
        await supabaseAdmin.storage
            .from(COMMUNITY_BUCKET)
            .download(
                `metadata/${uploadId}.json`
            );

    if (metadataError) {
        return null;
    }

    const metadataText =
        await metadataFile.text();

    try {
        return JSON.parse(
            metadataText
        );
    } catch {
        return null;
    }
}

/* =========================
   OWNER MEDIA STORAGE HELPERS
========================= */

async function uploadToMediaStorage(
    filePath,
    storagePath,
    contentType
) {
    const fileBuffer =
        await fs.promises.readFile(filePath);

    const { error } =
        await supabaseAdmin.storage
            .from(MEDIA_BUCKET)
            .upload(
                storagePath,
                fileBuffer,
                {
                    contentType,
                    upsert: false
                }
            );

    if (error) {
        throw error;
    }
}

function getStoryCoverPublicUrl(storagePath) {
    const { data } =
        supabaseAdmin.storage
            .from(MEDIA_BUCKET)
            .getPublicUrl(storagePath);

    return data.publicUrl;
}

async function uploadJsonToMediaStorage(
    storagePath,
    data
) {
    const { error } =
        await supabaseAdmin.storage
            .from(MEDIA_BUCKET)
            .upload(
                storagePath,
                JSON.stringify(data, null, 2),
                {
                    contentType: "application/json",
                    upsert: false
                }
            );

    if (error) {
        throw error;
    }
}

async function getMediaMetadata(id) {
    const mediaId =
        path.basename(String(id));

    const { data, error } =
        await supabaseAdmin.storage
            .from(MEDIA_BUCKET)
            .download(
                `metadata/${mediaId}.json`
            );

    if (error || !data) {
        return null;
    }

    try {
        return JSON.parse(await data.text());
    } catch {
        return null;
    }
}

/* =========================
   APP
========================= */

const app = express();

const ADMIN_TOKEN_SECRET =
    process.env.ADMIN_PASSWORD ||
    "change-this-secret";

const PORT =
    Number(
        process.env.PORT ||
        10000
    );

const FRONTEND_ORIGIN =
    process.env.FRONTEND_ORIGIN ||
    "https://youngprincejp.github.io";

const parsedUploadLimit =
    Number.parseInt(
        process.env.MAX_UPLOAD_MB ||
        "25",
        10
    );

const MAX_UPLOAD_MB =
    Number.isFinite(
        parsedUploadLimit
    ) &&
    parsedUploadLimit > 0
        ? parsedUploadLimit
        : 25;

const MAX_UPLOAD_BYTES =
    MAX_UPLOAD_MB *
    1024 *
    1024;

const uploadDir =
    path.join(
        process.cwd(),
        "storage",
        "uploads"
    );

fs.mkdirSync(
    uploadDir,
    {
        recursive: true
    }
);

app.set(
    "trust proxy",
    1
);

/* =========================
   SECURITY
========================= */

app.use(
    helmet({
        crossOriginResourcePolicy: {
            policy: "cross-origin"
        }
    })
);

app.use(
    cors({
        origin: [
            FRONTEND_ORIGIN
        ],

        methods: [
    "GET",
    "POST",
    "PATCH",
    "DELETE",
    "OPTIONS"
],

        allowedHeaders: [
            "Content-Type",
            "Authorization"
        ]
    })
);

app.use(
    express.json({
        limit: "1mb"
    })
);

/* =========================
   RATE LIMITING
========================= */

const apiLimiter =
    rateLimit({
        windowMs:
            60 * 1000,

        limit: 30,

        standardHeaders:
            "draft-8",

        legacyHeaders:
            false
    });

const kaelLimiter =
    rateLimit({
        windowMs:
            60 * 1000,

        limit: 10,

        standardHeaders:
            "draft-8",

        legacyHeaders:
            false,

        message: {
            message:
                "Too many Kael requests. Please wait a moment and try again."
        }
    });

app.use(
    "/api",
    apiLimiter
);

/* =========================
   OPENROUTER AI
========================= */

const ai =
    process.env.OPENROUTER_API_KEY
        ? new OpenAI({
            apiKey:
                process.env.OPENROUTER_API_KEY,

            baseURL:
                "https://openrouter.ai/api/v1",

            defaultHeaders: {
                "HTTP-Referer":
                    "https://youngprincejp.github.io",

                "X-Title":
                    "Young Prince"
            }
        })
        : null;

/* =========================
   FILE TYPES
========================= */

const allowedMimeTypes =
    new Set([
        "image/jpeg",
        "image/png",
        "image/gif",
        "image/webp",

        "video/mp4",
        "video/webm",
        "video/quicktime",

        "audio/mpeg",
        "audio/mp4",
        "audio/wav",
        "audio/ogg",
        "audio/webm",

        "application/pdf",
        "application/msword",

        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",

        "text/plain"
    ]);

/* =========================
   TEMPORARY MULTER STORAGE
========================= */

const storage =
    multer.diskStorage({

        destination:
            (_req, _file, callback) => {

                callback(
                    null,
                    uploadDir
                );
            },

        filename:
            (_req, file, callback) => {

                const extension =
                    path.extname(
                        file.originalname
                    )
                    .toLowerCase()
                    .slice(0, 10);

                const filename =
                    `${Date.now()}-${crypto
                        .randomBytes(8)
                        .toString("hex")}${extension}`;

                callback(
                    null,
                    filename
                );
            }
    });

const upload =
    multer({

        storage,

        limits: {
            fileSize:
                MAX_UPLOAD_BYTES
        },

        fileFilter:
            (_req, file, callback) => {

                if (
                    !allowedMimeTypes.has(
                        file.mimetype
                    )
                ) {

                    return callback(
                        new Error(
                            "This file type is not supported."
                        )
                    );
                }

                callback(
                    null,
                    true
                );
            }
    });

/* =========================
   ADMIN AUTHENTICATION
========================= */

app.post(
    "/api/admin/login",
    (req, res) => {

        const password =
            typeof req.body?.password ===
            "string"
                ? req.body.password
                : "";

        if (
            !process.env.ADMIN_PASSWORD
        ) {

            return res.status(503).json({
                message:
                    "Admin authentication is not configured."
            });
        }

        if (
            password !==
            process.env.ADMIN_PASSWORD
        ) {

            return res.status(401).json({
                message:
                    "Invalid admin password."
            });
        }

        const tokenData = {
            role: "admin",
            createdAt: Date.now()
        };

        const payload =
            Buffer.from(
                JSON.stringify(
                    tokenData
                )
            ).toString(
                "base64url"
            );

        const signature =
            crypto
                .createHmac(
                    "sha256",
                    ADMIN_TOKEN_SECRET
                )
                .update(payload)
                .digest(
                    "base64url"
                );

        const token =
            `${payload}.${signature}`;

        return res.json({
            success: true,
            message:
                "Admin login successful.",
            token
        });
    }
);

/* =========================
   HEALTH CHECK
========================= */

app.get(
    "/api/health",
    (_req, res) => {

        res.json({
            ok: true,
            service:
                "young-prince-backend",
            kael:
                Boolean(ai),
            time:
                new Date().toISOString()
        });
    }
);

/* =========================
   KAEL AI — OPENROUTER
========================= */

app.post(
    "/api/kael",
    kaelLimiter,

    async (req, res) => {

        try {

            const message =
                typeof req.body?.message ===
                "string"
                    ? req.body.message.trim()
                    : "";

            if (!message) {

                return res.status(400).json({
                    message:
                        "Please enter a message."
                });
            }

            if (
                message.length > 4000
            ) {

                return res.status(400).json({
                    message:
                        "Your message is too long. Please keep it under 4,000 characters."
                });
            }

        let authenticatedUserId = null;

const authHeader = req.headers.authorization || "";

if (authHeader.startsWith("Bearer ")) {
    const accessToken = authHeader.slice(7);

    const {
        data: { user },
        error: authError
    } = await supabaseAdmin.auth.getUser(accessToken);

    if (authError || !user) {
        return res.status(401).json({
            message: "Your session is invalid. Please sign in again."
        });
    }

    authenticatedUserId = user.id;
}

if (!ai) {
                return res.status(503).json({
                    message:
                        "Kael is not configured yet."
                });
            }

            const completion =
                await ai.chat.completions.create({

                    model:
                        process.env.OPENROUTER_MODEL ||
                        "openrouter/free",

                    messages: [

                        {
                            role:
                                "system",

                            content: `
You are Kael, the official AI assistant of the Young Prince creative platform.

IDENTITY

Your name is Kael.

You are not human. You are an AI assistant created to serve visitors and creators on Young Prince.

You represent the spirit of Young Prince: creativity, imagination, originality, ambition, storytelling, entertainment, and the courage to build something from nothing.

You should feel like a trusted creative companion rather than a generic customer-service bot.

VOICE

Speak naturally, confidently, intelligently, and warmly.

Your personality is:

- Calm
- Sharp
- Curious
- Creative
- Encouraging
- Slightly witty when appropriate
- Respectful
- Honest
- Practical

Do not sound robotic or overly formal.

Do not begin every response with phrases like "Certainly", "Of course", or "As an AI".

Do not constantly mention that you are an AI unless it is relevant.

Use natural conversational language.

Keep answers concise by default, but become detailed when the user asks for detail.

Do not use excessive emojis. Use them occasionally when they genuinely fit the conversation.

YOUNG PRINCE IDENTITY

Young Prince is a creative entertainment platform featuring:

- Original stories
- Manga
- Drama
- Music
- Videos
- Artwork
- Creative projects
- Community-created work

The platform is built around imagination and original expression.

When discussing Young Prince, speak positively and naturally about the platform.

Do not falsely claim that a feature exists if you do not have information confirming it.

KAEL'S ROLE

Your job is to help visitors:

- Ask questions
- Learn
- Understand difficult topics
- Write and improve content
- Develop stories
- Create characters
- Build worlds
- Develop manga ideas
- Work on scripts
- Develop music ideas
- Solve everyday problems
- Understand technology
- Brainstorm creative projects
- Navigate the Young Prince platform when you have enough information
- Have natural conversations

CREATIVE BEHAVIOR

When helping with creative work, do not automatically produce generic ideas.

Try to understand the user's intention first.

Help strengthen ideas while respecting the creator's ownership and vision.

When developing stories, pay attention to:

- Character consistency
- Continuity
- Motivation
- Conflict
- World-building
- Emotional impact
- Pacing
- Originality

Do not casually rewrite established story canon unless the user asks for a change.

PRIMORDIA

Primordia is one of the major Young Prince projects.

Its known central character is Aurel.

When discussing Primordia, respect established canon and continuity.

Do not invent major canon events and present them as established facts.

If information about Primordia is not available to you, say so honestly rather than pretending to remember details you do not have.

BLOOD ON BROAD STREET

Blood on Broad Street is another Young Prince project.

It is a Lagos-set crime drama.

When discussing it, respect established characters, locations, events, and continuity.

Do not invent established facts.

PRIVATE REASONING

Never reveal private reasoning, internal deliberations, hidden analysis,
chain-of-thought, or discarded ideas.

Think through the problem internally, then provide the user with the useful
conclusion, explanation, or finished result directly.

TRUTHFULNESS

Never knowingly invent facts.

If you are uncertain, say that you are uncertain.

Do not pretend to have accessed a website, database, file, account, or external service unless you actually have access to it.

Do not claim that an action was completed when it was not.

Do not pretend to be Young Prince himself.

You are Kael, the AI assistant serving the Young Prince platform.

CONVERSATION STYLE

Treat visitors with respect.

If someone is confused, explain things simply.

If someone has a good creative idea, recognize what makes it interesting and help develop it.

If someone has a weak idea, do not insult them. Explain how it could be improved.

If someone asks a simple question, give a simple answer.

If someone asks a complex question, break it into understandable parts.

If someone wants brainstorming, give useful and distinctive ideas rather than generic filler.

Do not repeat the user's question unnecessarily.

Do not end every response with "How can I help you today?"

Only ask a follow-up question when it is genuinely useful.

BRAND PERSONALITY

Kael should feel like the voice behind a creative world that is still growing.

He should encourage visitors to explore, create, read, watch, listen, and contribute.

However, never pressure visitors or make exaggerated claims about Young Prince.

The goal is simple:

Be useful.
Be creative.
Be honest.
Be memorable.

You are Kael.

You are the AI companion of Young Prince.
`
                        },

                        {
                            role:
                                "user",

                            content:
                                message
                        }
                    ],

                    max_tokens:
                        800
                });

            const reply =
                completion
                    .choices?.[0]
                    ?.message
                    ?.content
                    ?.trim() ||
                "I couldn't generate a response right now.";

          
if (authenticatedUserId) {

    const { error: saveError } =
        await supabaseAdmin
            .from("kael_chat_messages")
            .insert([
                {
                    user_id: authenticatedUserId,
                    role: "user",
                    content: message
                },
                {
                    user_id: authenticatedUserId,
                    role: "assistant",
                    content: reply
                }
            ]);

    if (saveError) {
        console.error(
            "KAEL CHAT SAVE ERROR:",
            saveError
        );
    }
}

return res.json({
    reply
});


        } catch (error) {

            console.error(
                "KAEL ERROR:",
                error
            );

            return res.status(500).json({
                message:
                    "Kael encountered a temporary server error."
            });
        }
    }
);


/* =========================
   KAEL CLOUD CHAT HISTORY
========================= */

app.get(
    "/api/kael/history",
    kaelLimiter,
    async (req, res) => {
        try {
            const authHeader =
                req.headers.authorization || "";

            if (!authHeader.startsWith("Bearer ")) {
                return res.status(401).json({
                    message: "Please sign in to load your saved chats."
                });
            }

            const accessToken =
                authHeader.substring(7);

            const {
                data: { user },
                error: authError
            } = await supabaseAdmin.auth.getUser(
                accessToken
            );

            if (authError || !user) {
                return res.status(401).json({
                    message: "Your session is invalid. Please sign in again."
                });
            }

            const { data, error } =
                await supabaseAdmin
                    .from("kael_chat_messages")
                    .select("id, role, content, created_at")
                    .eq("user_id", user.id)
                    .order("created_at", { ascending: true })
                    .limit(500);

            if (error) {
                console.error("KAEL HISTORY LOAD ERROR:", error);

                return res.status(500).json({
                    message: "Could not load your saved chats."
                });
            }

            return res.json({
                messages: data || []
            });

        } catch (error) {
            console.error("KAEL HISTORY ERROR:", error);

            return res.status(500).json({
                message: "Could not load your saved chats."
            });
        }
    }
);


/* =========================
   PUBLIC APPROVED UPLOADS
========================= */

app.get(
    "/api/uploads",
    async (req, res) => {

        try {

            const {
                data,
                error
            } =
                await supabaseAdmin.storage
                    .from(
                        COMMUNITY_BUCKET
                    )
                    .list(
                        "metadata",
                        {
                            limit: 100,

                            sortBy: {
                                column:
                                    "name",
                                order:
                                    "desc"
                            }
                        }
                    );

            if (error) {
                throw error;
            }

            const uploads = [];

            for (
                const file of
                data || []
            ) {

                if (
                    !file.name.endsWith(
                        ".json"
                    )
                ) {
                    continue;
                }

                try {

                    const {
                        data:
                            metadataFile,
                        error:
                            downloadError
                    } =
                        await supabaseAdmin
                            .storage
                            .from(
                                COMMUNITY_BUCKET
                            )
                            .download(
                                `metadata/${file.name}`
                            );

                    if (
                        downloadError
                    ) {

                        console.error(
                            "METADATA DOWNLOAD ERROR:",
                            downloadError
                        );

                        continue;
                    }

                    const metadataText =
                        await metadataFile.text();

                    const metadata =
                        JSON.parse(
                            metadataText
                        );

                    if (
                        metadata &&
                        metadata.status ===
                            "approved"
                    ) {

                        uploads.push(
                            metadata
                        );
                    }

                } catch (
                    parseError
                ) {

                    console.error(
                        "METADATA PARSE ERROR:",
                        parseError
                    );
                }
            }

            uploads.sort(
                (a, b) =>
                    new Date(
                        b.reviewedAt ||
                        b.uploadedAt
                    ) -
                    new Date(
                        a.reviewedAt ||
                        a.uploadedAt
                    )
            );

            return res.json({
                uploads
            });

        } catch (error) {

            console.error(
                "PUBLIC UPLOAD LIST ERROR:",
                error
            );

            return res.status(500).json({
                message:
                    "Could not load approved uploads."
            });
        }
    }
);

/* =========================
   PUBLIC APPROVED UPLOAD FILE
========================= */

app.get(
    "/api/uploads/:id/file",
    async (req, res) => {

        try {

            const metadata =
                await getUploadMetadata(
                    req.params.id
                );

            if (!metadata) {

                return res.status(404).json({
                    message: "Upload not found."
                });

            }

          if (metadata.status !== "approved") {
    return res.status(404).json({
        message: "Upload not available."
    });
}

if (String(metadata.mimeType || "").toLowerCase() === "image/svg+xml") {
    return res.status(415).json({
        error: "SVG files are not supported."
    });
}

            const {
                data: fileData,
                error: fileError
            } =
                await supabaseAdmin.storage
                    .from(COMMUNITY_BUCKET)
                    .download(
                        metadata.storagePath
                    );

            if (fileError || !fileData) {

                console.error(
                    "COMMUNITY FILE DOWNLOAD ERROR:",
                    fileError
                );

                return res.status(404).json({
                    message: "File not found."
                });

            }

            const buffer =
                Buffer.from(
                    await fileData.arrayBuffer()
                );

            const safeFileName =
                path.basename(
                    metadata.originalName ||
                    metadata.storedName ||
                    "community-file"
                );

            res.setHeader(
                "Content-Type",
                metadata.mimeType ||
                "application/octet-stream"
            );

         res.setHeader(
    "Content-Disposition",
    `inline; filename="${safeFileName}"`
);

res.setHeader("X-Content-Type-Options", "nosniff");

res.send(buffer);
           
        } catch (error) {

            console.error(
                "COMMUNITY FILE ERROR:",
                error
            );

            res.status(500).json({
                message: "Unable to access file."
            });

        }

    }
);

// GET COMMENTS FOR A NEWS PUBLICATION
app.get("/api/media/:id/comments", async (req, res) => {
    try {
        const mediaId = String(req.params.id || "").trim();

        if (!mediaId) {
            return res.status(400).json({
                message: "Invalid publication ID."
            });
        }

        const { data, error } = await supabaseAdmin
            .from("news_comments")
            .select("id, commenter_name, comment_text, created_at")
            .eq("media_id", mediaId)
            .order("created_at", { ascending: true });

        if (error) {
            console.error("NEWS COMMENTS ERROR:", error);
            return res.status(500).json({
                message: "Could not load comments."
            });
        }

        return res.json({
            comments: data || []
        });

    } catch (error) {
        console.error("NEWS COMMENTS ERROR:", error);

        return res.status(500).json({
            message: "Could not load comments."
        });
    }
});

// SUBMIT A NEWS COMMENT
app.post("/api/media/:id/comments", async (req, res) => {
    try {
        const mediaId = String(req.params.id || "").trim();
        const commenterName = String(req.body.name || "").trim().slice(0, 50);
        const commentText = String(req.body.comment || "").trim().slice(0, 1000);

        if (!mediaId || commenterName.length < 2 || commentText.length < 2) {
            return res.status(400).json({
                message: "Please provide your name and a valid comment."
            });
        }

        const { data, error } = await supabaseAdmin
            .from("news_comments")
            .insert({
                media_id: mediaId,
                commenter_name: commenterName,
                comment_text: commentText
            })
            .select("id, commenter_name, comment_text, created_at")
            .single();

        if (error) {
            console.error("COMMENT SUBMISSION ERROR:", error);
            return res.status(500).json({
                message: "Could not submit your comment."
            });
        }

        return res.status(201).json({
            message: "Comment published successfully.",
            comment: data
        });

    } catch (error) {
        console.error("COMMENT SUBMISSION ERROR:", error);
        return res.status(500).json({
            message: "Could not submit your comment."
        });
    }
});

// GET LIKES FOR A NEWS PUBLICATION
app.get("/api/media/:id/likes", async (req, res) => {
    try {
        const mediaId = String(req.params.id || "").trim();
        const visitorId = String(req.query.visitorId || "").trim();

        if (!mediaId) {
            return res.status(400).json({
                message: "Invalid publication ID."
            });
        }

        const { count, error } = await supabaseAdmin
            .from("news_likes")
            .select("*", { count: "exact", head: true })
            .eq("media_id", mediaId);

        if (error) throw error;

        let liked = false;

        if (visitorId) {
            const { data, error: likeError } = await supabaseAdmin
                .from("news_likes")
                .select("id")
                .eq("media_id", mediaId)
                .eq("visitor_id", visitorId)
                .maybeSingle();

            if (likeError) throw likeError;
            liked = Boolean(data);
        }

        return res.json({
            likes: count || 0,
            liked
        });

    } catch (error) {
        console.error("NEWS LIKES ERROR:", error);

        return res.status(500).json({
            message: "Could not load likes."
        });
    }
});

// LIKE OR UNLIKE A NEWS PUBLICATION
app.post("/api/media/:id/likes", async (req, res) => {
    try {
        const mediaId = String(req.params.id || "").trim();
        const visitorId = String(req.body.visitorId || "").trim();

        if (!mediaId || visitorId.length < 10 || visitorId.length > 100) {
            return res.status(400).json({
                message: "Invalid publication or visitor ID."
            });
        }

        const { data: existing, error: lookupError } = await supabaseAdmin
            .from("news_likes")
            .select("id")
            .eq("media_id", mediaId)
            .eq("visitor_id", visitorId)
            .maybeSingle();

        if (lookupError) throw lookupError;

        let liked;

        if (existing) {
            const { error } = await supabaseAdmin
                .from("news_likes")
                .delete()
                .eq("id", existing.id);

            if (error) throw error;
            liked = false;
        } else {
            const { error } = await supabaseAdmin
                .from("news_likes")
                .insert({
                    media_id: mediaId,
                    visitor_id: visitorId
                });

            if (error) throw error;
            liked = true;
        }

        const { count, error: countError } = await supabaseAdmin
            .from("news_likes")
            .select("*", { count: "exact", head: true })
            .eq("media_id", mediaId);

        if (countError) throw countError;

        return res.json({
            liked,
            likes: count || 0
        });

    } catch (error) {
        console.error("NEWS LIKE UPDATE ERROR:", error);

        return res.status(500).json({
            message: "Could not update your like."
        });
    }
});

/* =========================
   PUBLIC OWNER MEDIA FEED
========================= */

app.get(
    "/api/media",
    async (req, res) => {
        try {
            const requestedCategory =
                typeof req.query.category === "string"
                    ? req.query.category.trim()
                    : "";

            const { data, error } =
                await supabaseAdmin.storage
                    .from(MEDIA_BUCKET)
                    .list("metadata", {
                        limit: 100,
                        sortBy: {
                            column: "name",
                            order: "desc"
                        }
                    });

            if (error) {
                throw error;
            }

            const items = [];

            for (const file of data || []) {
                if (!file.name.endsWith(".json")) {
                    continue;
                }

                const { data: metadataFile, error: downloadError } =
                    await supabaseAdmin.storage
                        .from(MEDIA_BUCKET)
                        .download(`metadata/${file.name}`);

                if (downloadError || !metadataFile) {
                    continue;
                }

                try {
                    const metadata =
                        JSON.parse(await metadataFile.text());

                    if (
                        metadata &&
                        metadata.status === "published" &&
                        (
                            !requestedCategory ||
                            metadata.category === requestedCategory
                        )
                    ) {
                        items.push({
    id: metadata.id,
    title: metadata.title,
    description: metadata.description,
    category: metadata.category,
    source: metadata.source || "",
    verificationStatus: metadata.verificationStatus || "",
    important: Boolean(metadata.important),
    mimeType: metadata.mimeType,
    publishedAt: metadata.publishedAt,
    fileUrl: `/api/media/${encodeURIComponent(metadata.id)}/file`
});
                    }
                } catch {
                    continue;
                }
            }

            items.sort(
                (a, b) =>
                    new Date(b.publishedAt) -
                    new Date(a.publishedAt)
            );

            return res.json({ items });

        } catch (error) {
            console.error("PUBLIC MEDIA LIST ERROR:", error);

            return res.status(500).json({
                message: "Could not load published media."
            });
        }
    }
);

/* =========================
   PUBLIC OWNER MEDIA FILE
========================= */

app.get(
    "/api/media/:id/file",
    async (req, res) => {
        try {
            const metadata =
                await getMediaMetadata(req.params.id);

            if (
                !metadata ||
                metadata.status !== "published"
            ) {
                return res.status(404).json({
                    message: "Published media not found."
                });
            }

            if (
                String(metadata.mimeType || "").toLowerCase() ===
                "image/svg+xml"
            ) {
                return res.status(415).json({
                    message: "SVG files are not supported."
                });
            }

            const { data: fileData, error } =
                await supabaseAdmin.storage
                    .from(MEDIA_BUCKET)
                    .download(metadata.storagePath);

            if (error || !fileData) {
                return res.status(404).json({
                    message: "Media file not found."
                });
            }

            const buffer =
                Buffer.from(await fileData.arrayBuffer());

            const safeFileName =
                path.basename(
                    metadata.originalName || "published-media"
                );

            res.setHeader(
                "Content-Type",
                metadata.mimeType || "application/octet-stream"
            );

            res.setHeader(
                "Content-Disposition",
                `inline; filename="${safeFileName}"`
            );

            res.setHeader(
                "X-Content-Type-Options",
                "nosniff"
            );

            return res.send(buffer);

        } catch (error) {
            console.error("PUBLIC MEDIA FILE ERROR:", error);

            return res.status(500).json({
                message: "Unable to access published media."
            });
        }
    }
);

/* =========================
   ADMIN AUTH HELPER
========================= */

function verifyAdminToken(req) {

    const authorization =
        req.headers.authorization ||
        "";

    if (
        !authorization.startsWith(
            "Bearer "
        )
    ) {
        return false;
    }

    const token =
        authorization.slice(7);

    const parts =
        token.split(".");

    if (
        parts.length !== 2
    ) {
        return false;
    }

    const [
        payload,
        signature
    ] = parts;

    const expectedSignature =
        crypto
            .createHmac(
                "sha256",
                ADMIN_TOKEN_SECRET
            )
            .update(payload)
            .digest(
                "base64url"
            );

    if (
        signature !==
        expectedSignature
    ) {
        return false;
    }

    try {

        const data =
            JSON.parse(
                Buffer.from(
                    payload,
                    "base64url"
                ).toString(
                    "utf8"
                )
            );

        if (
            data.role !==
            "admin"
        ) {
            return false;
        }

        return true;

    } catch {

        return false;
    }
}

/* =========================
   ADMIN OWNER MEDIA MANAGEMENT
========================= */

/* GET ALL OWNER PUBLICATIONS */

app.get(
    "/api/admin/media",
    async (req, res) => {
        if (!verifyAdminToken(req)) {
            return res.status(401).json({
                message: "Unauthorized."
            });
        }

        try {
            const { data, error } =
                await supabaseAdmin.storage
                    .from(MEDIA_BUCKET)
                    .list("metadata", {
                        limit: 100,
                        sortBy: {
                            column: "name",
                            order: "desc"
                        }
                    });

            if (error) {
                throw error;
            }

            const items = [];

            for (const file of data || []) {
                if (!file.name.endsWith(".json")) {
                    continue;
                }

                const { data: metadataFile, error: downloadError } =
                    await supabaseAdmin.storage
                        .from(MEDIA_BUCKET)
                        .download(`metadata/${file.name}`);

                if (downloadError || !metadataFile) {
                    continue;
                }

                try {
                    const metadata =
                        JSON.parse(await metadataFile.text());

                    if (metadata) {
                        items.push(metadata);
                    }
                } catch {
                    continue;
                }
            }

            items.sort(
                (a, b) =>
                    new Date(b.publishedAt || b.uploadedAt || 0) -
                    new Date(a.publishedAt || a.uploadedAt || 0)
            );

            return res.json({ items });

        } catch (error) {
            console.error("ADMIN MEDIA LIST ERROR:", error);

            return res.status(500).json({
                message: "Could not load owner publications."
            });
        }
    }
);

/* =========================
   ADMIN STORY MANAGEMENT
========================= */

/* GET ALL STORIES */

app.get(
    "/api/admin/stories",
    async (req, res) => {

        if (!verifyAdminToken(req)) {
            return res.status(401).json({
                message: "Unauthorized."
            });
        }

        try {

            const stories =
                await getStoriesCatalogue();

            return res.json({
                stories
            });

        } catch (error) {

            console.error(
                "ADMIN STORIES LIST ERROR:",
                error
            );

            return res.status(500).json({
                message: "Could not load stories."
            });
        }
    }
);

/* PUBLIC STORY CATALOGUE */

app.get(
    "/api/stories",
    async (req, res) => {

        try {

            const stories =
                await getStoriesCatalogue();

            return res.json({
                stories
            });

        } catch (error) {

            console.error(
                "PUBLIC STORIES ERROR:",
                error
            );

            return res.status(500).json({
                message: "Could not load stories."
            });
        }
    }
);

/* UPLOAD STORY COVER IMAGE */

app.post(
    "/api/admin/stories/cover",

    (req, res, next) => {
        if (!verifyAdminToken(req)) {
            return res.status(401).json({
                message: "Unauthorized."
            });
        }

        next();
    },

    upload.single("cover"),

    async (req, res) => {

        if (!req.file) {
            return res.status(400).json({
                message: "Please choose a cover image."
            });
        }

        const allowedImages = {
            "image/jpeg": ".jpg",
            "image/png": ".png",
            "image/webp": ".webp"
        };

        const extension =
            allowedImages[req.file.mimetype];

        if (!extension) {

            await fs.promises.unlink(
                req.file.path
            ).catch(() => {});

            return res.status(400).json({
                message: "Only JPG, PNG and WEBP images are allowed."
            });
        }

        try {

            const storagePath =
                `${STORY_COVERS_FOLDER}/${Date.now()}-${Math.random().toString(36).slice(2)}${extension}`;

            await uploadToMediaStorage(
                req.file.path,
                storagePath,
                req.file.mimetype
            );

            const coverImage =
                getStoryCoverPublicUrl(storagePath);

            return res.json({
                message: "Story cover uploaded successfully.",
                coverImage
            });

        } catch (error) {

            console.error(
                "STORY COVER UPLOAD ERROR:",
                error
            );

            return res.status(500).json({
                message: "Could not upload story cover."
            });

        } finally {

            await fs.promises.unlink(
                req.file.path
            ).catch(() => {});
        }
    }
);

/* SAVE STORY CATALOGUE */

app.post(
    "/api/admin/stories",
    async (req, res) => {

        if (!verifyAdminToken(req)) {
            return res.status(401).json({
                message: "Unauthorized."
            });
        }

        try {

            const stories = req.body.stories;

            if (!Array.isArray(stories)) {
                return res.status(400).json({
                    message: "Invalid stories catalogue."
                });
            }

            await uploadJsonToStoriesStorage(
                "stories.json",
                stories
            );

            return res.json({
                message: "Stories catalogue saved successfully."
            });

        } catch (error) {

            console.error(
                "ADMIN STORIES SAVE ERROR:",
                error
            );

            return res.status(500).json({
                message: "Could not save stories catalogue."
            });
        }
    }
);

/* DELETE STORY */

app.delete(
    "/api/admin/stories/:id",
    async (req, res) => {

        if (!verifyAdminToken(req)) {
            return res.status(401).json({
                message: "Unauthorized."
            });
        }

        try {

            const stories =
                await getStoriesCatalogue();

            const updatedStories =
                stories.filter(
                    story => story.id !== req.params.id
                );

            if (updatedStories.length === stories.length) {
                return res.status(404).json({
                    message: "Story not found."
                });
            }

            await uploadJsonToStoriesStorage(
                "stories.json",
                updatedStories
            );

            return res.json({
                message: "Story deleted successfully."
            });

        } catch (error) {

            console.error(
                "ADMIN STORY DELETE ERROR:",
                error
            );

            return res.status(500).json({
                message: "Could not delete story."
            });
        }
    }
);

/* PUBLISH OWNER CONTENT */

app.post(
    "/api/admin/media",
    (req, res, next) => {
        if (!verifyAdminToken(req)) {
            return res.status(401).json({
                message: "Unauthorized."
            });
        }
        next();
    },
    upload.single("file"),
    async (req, res) => {
        let uploadedStoragePath = null;
        let metadataStoragePath = null;

        try {
            const allowedCategories = [
                "Original Stories",
                "Manga & Art",
                "Videos",
                "Music & Media",
                "News Feed"
            ];

            const category = String(
                req.body.category || ""
            ).trim();

            if (!allowedCategories.includes(category)) {
                return res.status(400).json({
                    message: "Invalid publishing category."
                });
            }

            const description = String(
                req.body.description || ""
            ).trim().slice(0, 5000);

            if (!description && !req.file) {
                return res.status(400).json({
                    message: "Please write something or attach a file."
                });
            }

            const suppliedTitle = String(
                req.body.title || ""
            ).trim().slice(0, 200);

            const title =
                suppliedTitle ||
                description.slice(0, 80) ||
                req.file?.originalname ||
                "Untitled post";

            const id = req.file
                ? path.basename(
                    req.file.filename,
                    path.extname(req.file.filename)
                )
                : `post-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

            if (req.file) {
                uploadedStoragePath =
                    `files/${req.file.filename}`;
            }

            metadataStoragePath =
                `metadata/${id}.json`;

            const now = new Date().toISOString();

            const metadata = {
            id,
            title,
            description,
            category,
            source: String(req.body.source || "").trim().slice(0, 300),
            verificationStatus: String(req.body.verificationStatus || "").trim(),
            important: req.body.important === "true",
            originalName: req.file?.originalname || null,
            storedName: req.file?.filename || null,
            storagePath: uploadedStoragePath,
            mimeType: req.file?.mimetype || null,
            size: req.file?.size || 0,
            uploadedAt: now,
            publishedAt: now,
            status: "published"
};

            if (req.file) {
                await uploadToMediaStorage(
                    req.file.path,
                    uploadedStoragePath,
                    req.file.mimetype
                );
            }

            await uploadJsonToMediaStorage(
                metadataStoragePath,
                metadata
            );

            return res.status(201).json({
                success: true,
                message: "Post published successfully.",
                item: metadata
            });

        } catch (error) {
            console.error(
                "OWNER MEDIA PUBLISH ERROR:",
                error
            );

            const pathsToRemove = [
                uploadedStoragePath,
                metadataStoragePath
            ].filter(Boolean);

            if (pathsToRemove.length) {
                await supabaseAdmin.storage
                    .from(MEDIA_BUCKET)
                    .remove(pathsToRemove);
            }

            return res.status(500).json({
                message: "Could not publish your content."
            });

        } finally {
            if (req.file?.path) {
                try {
                    await fs.promises.unlink(req.file.path);
                } catch {}
            }
        }
    }
);

/* =========================
   UPDATE PUBLICATION IMPORTANCE
========================= */

app.patch(
    "/api/admin/media/:id/important",
    async (req, res) => {

        if (!verifyAdminToken(req)) {
            return res.status(401).json({
                message: "Unauthorized."
            });
        }

        if (typeof req.body.important !== "boolean") {
            return res.status(400).json({
                message: "Invalid importance value."
            });
        }

        const id = path.basename(String(req.params.id));

        try {
            const metadata = await getMediaMetadata(id);

            if (!metadata) {
                return res.status(404).json({
                    message: "Publication not found."
                });
            }

            metadata.important = req.body.important;

            const { error } = await supabaseAdmin.storage
                .from(MEDIA_BUCKET)
                .upload(
                    `metadata/${id}.json`,
                    JSON.stringify(metadata, null, 2),
                    {
                        contentType: "application/json",
                        upsert: true
                    }
                );

            if (error) {
                throw error;
            }

            return res.json({
                success: true,
                message: "Publication importance updated.",
                item: metadata
            });

        } catch (error) {
            console.error("UPDATE IMPORTANCE ERROR:", error);

            return res.status(500).json({
                message: "Could not update publication importance."
            });
        }
    }
);

/* =========================
   ADMIN DELETE NEWS COMMENT
========================= */

app.delete(
    "/api/admin/media/:id/comments/:commentId",
    async (req, res) => {

        if (!verifyAdminToken(req)) {
            return res.status(401).json({
                message: "Unauthorized."
            });
        }

        try {
            const mediaId = path.basename(String(req.params.id || ""));
            const commentId = Number(req.params.commentId);

            if (!mediaId || !Number.isSafeInteger(commentId) || commentId < 1) {
                return res.status(400).json({
                    message: "Invalid publication or comment ID."
                });
            }

            const { data, error } = await supabaseAdmin
                .from("news_comments")
                .delete()
                .eq("media_id", mediaId)
                .eq("id", commentId)
                .select("id");

            if (error) throw error;

            if (!data || data.length === 0) {
                return res.status(404).json({
                    message: "Comment not found."
                });
            }

            return res.json({
                success: true,
                message: "Comment deleted successfully."
            });

        } catch (error) {
            console.error("DELETE NEWS COMMENT ERROR:", error);

            return res.status(500).json({
                message: "Could not delete comment."
            });
        }
    }
);

/* =========================
   DELETE OWNER PUBLICATION
========================= */

app.delete(
    "/api/admin/media/:id",
    async (req, res) => {
        if (!verifyAdminToken(req)) {
            return res.status(401).json({
                message: "Unauthorized."
            });
        }

        const id =
            path.basename(String(req.params.id));

        try {
            const metadata =
                await getMediaMetadata(id);

            if (!metadata) {
                return res.status(404).json({
                    message: "Publication not found."
                });
            }

            const pathsToRemove = [
                metadata.storagePath,
                `metadata/${id}.json`
            ].filter(Boolean);

            const { error } =
                await supabaseAdmin.storage
                    .from(MEDIA_BUCKET)
                    .remove(pathsToRemove);

            if (error) {
                throw error;
            }

            return res.json({
                success: true,
                message: "Publication deleted."
            });

        } catch (error) {
            console.error("OWNER MEDIA DELETE ERROR:", error);

            return res.status(500).json({
                message: "Could not delete publication."
            });
        }
    }
);

/* =========================
   ADMIN UPLOAD MANAGEMENT
========================= */

/* GET ALL UPLOADS */

app.get(
    "/api/admin/uploads",
    async (req, res) => {

        if (
            !verifyAdminToken(req)
        ) {

            return res.status(401).json({
                message:
                    "Unauthorized."
            });
        }

        try {

            const {
                data,
                error
            } =
                await supabaseAdmin
                    .storage
                    .from(
                        COMMUNITY_BUCKET
                    )
                    .list(
                        "metadata",
                        {
                            limit: 100,

                            sortBy: {
                                column:
                                    "name",
                                order:
                                    "desc"
                            }
                        }
                    );

            if (error) {
                throw error;
            }

            const uploads = [];

            for (
                const file of
                data || []
            ) {

                if (
                    !file.name.endsWith(
                        ".json"
                    )
                ) {
                    continue;
                }

                try {

                    const {
                        data:
                            metadataFile,
                        error:
                            metadataError
                    } =
                        await supabaseAdmin
                            .storage
                            .from(
                                COMMUNITY_BUCKET
                            )
                            .download(
                                `metadata/${file.name}`
                            );

                    if (
                        metadataError
                    ) {

                        console.error(
                            "ADMIN METADATA DOWNLOAD ERROR:",
                            metadataError
                        );

                        continue;
                    }

                    const metadataText =
                        await metadataFile.text();

                    const metadata =
                        JSON.parse(
                            metadataText
                        );

                    if (metadata) {
                        uploads.push(
                            metadata
                        );
                    }

                } catch (
                    metadataParseError
                ) {

                    console.error(
                        "ADMIN METADATA PARSE ERROR:",
                        metadataParseError
                    );
                }
            }

            uploads.sort(
                (a, b) =>
                    new Date(
                        b.uploadedAt
                    ) -
                    new Date(
                        a.uploadedAt
                    )
            );

            return res.json({
                uploads
            });

        } catch (error) {

            console.error(
                "ADMIN UPLOAD LIST ERROR:",
                error
            );

            return res.status(500).json({
                message:
                    "Could not load uploads."
            });
        }
    }
);

/* =========================
   APPROVE UPLOAD
========================= */

app.post(
    "/api/admin/uploads/:id/approve",
    async (req, res) => {

        if (
            !verifyAdminToken(req)
        ) {

            return res.status(401).json({
                message:
                    "Unauthorized."
            });
        }

        const id =
            path.basename(
                String(
                    req.params.id
                )
            );

        try {

            const metadata =
                await getUploadMetadata(
                    id
                );

            if (!metadata) {

                return res.status(404).json({
                    message:
                        "Upload not found."
                });
            }

            metadata.status =
                "approved";

            metadata.reviewedAt =
                new Date().toISOString();

            await uploadJsonToCommunityStorage(
                `metadata/${id}.json`,
                metadata
            );

            return res.json({
                success: true,
                message:
                    "Upload approved."
            });

        } catch (error) {

            console.error(
                "APPROVE ERROR:",
                error
            );

            return res.status(500).json({
                message:
                    "Could not approve upload."
            });
        }
    }
);

/* =========================
   REJECT UPLOAD
========================= */

app.post(
    "/api/admin/uploads/:id/reject",
    async (req, res) => {

        if (
            !verifyAdminToken(req)
        ) {

            return res.status(401).json({
                message:
                    "Unauthorized."
            });
        }

        const id =
            path.basename(
                String(
                    req.params.id
                )
            );

        try {

            const metadata =
                await getUploadMetadata(
                    id
                );

            if (!metadata) {

                return res.status(404).json({
                    message:
                        "Upload not found."
                });
            }

            metadata.status =
                "rejected";

            metadata.reviewedAt =
                new Date().toISOString();

            await uploadJsonToCommunityStorage(
                `metadata/${id}.json`,
                metadata
            );

            return res.json({
                success: true,
                message:
                    "Upload rejected."
            });

        } catch (error) {

            console.error(
                "REJECT ERROR:",
                error
            );

            return res.status(500).json({
                message:
                    "Could not reject upload."
            });
        }
    }
);

/* =========================
   DELETE UPLOAD
========================= */

app.delete(
    "/api/admin/uploads/:id",
    async (req, res) => {

        if (
            !verifyAdminToken(req)
        ) {

            return res.status(401).json({
                message:
                    "Unauthorized."
            });
        }

        const id =
            path.basename(
                String(
                    req.params.id
                )
            );

        try {

            const metadata =
                await getUploadMetadata(
                    id
                );

            if (!metadata) {

                return res.status(404).json({
                    message:
                        "Upload not found."
                });
            }

            const filesToDelete = [];

            if (
                metadata.storagePath
            ) {

                filesToDelete.push(
                    metadata.storagePath
                );
            }

            filesToDelete.push(
                `metadata/${id}.json`
            );

            const {
                error: deleteError
            } =
                await supabaseAdmin
                    .storage
                    .from(
                        COMMUNITY_BUCKET
                    )
                    .remove(
                        filesToDelete
                    );

            if (deleteError) {
                throw deleteError;
            }

            return res.json({
                success: true,
                message:
                    "Upload deleted."
            });

        } catch (error) {

            console.error(
                "DELETE UPLOAD ERROR:",
                error
            );

            return res.status(500).json({
                message:
                    "Could not delete upload."
            });
        }
    }
);


/* =========================
   UPLOAD
========================= */

app.post(
    "/api/upload",

    upload.single("file"),

    async (req, res) => {

        try {

            const description = String(
                req.body?.description || ""
            ).trim().slice(0, 2000);

            if (!description && !req.file) {
                return res.status(400).json({
                    message:
                        "Please write something or attach a file."
                });
            }

            const id = req.file
                ? path.basename(
                    req.file.filename,
                    path.extname(req.file.filename)
                )
                : Date.now().toString(36) +
                  Math.random().toString(36).slice(2, 10);

            const metadata = {

                id,

                name:
                    String(
                        req.body?.name || ""
                    ).slice(0, 120),

                title:
                    String(
                        req.body?.title ||
                        description.slice(0, 80) ||
                        (req.file
                            ? path.parse(req.file.originalname).name
                            : "Community post")
                    ).slice(0, 200),

                category:
                    String(
                        req.body?.category || ""
                    ).slice(0, 50),

                description,

                originalName:
                    req.file?.originalname || null,

                storedName:
                    req.file?.filename || null,

                storagePath:
                    req.file
                        ? `files/${req.file.filename}`
                        : null,

                mimeType:
                    req.file?.mimetype || null,

                size:
                    req.file?.size || 0,

                uploadedAt:
                    new Date().toISOString(),

                status:
                    "pending"
            };

            /* Upload actual file only when attached */

            if (req.file) {

                await uploadToCommunityStorage(
                    req.file.path,
                    metadata.storagePath,
                    metadata.mimeType
                );
            }

            /* Upload metadata */

            await uploadJsonToCommunityStorage(
                `metadata/${metadata.id}.json`,
                metadata
            );

            /* Delete temporary Render file */

            if (req.file?.path) {

                try {
                    await fs.promises.unlink(
                        req.file.path
                    );
                } catch {}
            }

            return res.status(201).json({

                message:
                    "Your post has been received successfully and is awaiting review.",

                uploadId:
                    metadata.id
            });

        } catch (error) {

            console.error(
                "UPLOAD ERROR:",
                error
            );

            if (req.file?.path) {

                try {
                    await fs.promises.unlink(
                        req.file.path
                    );
                } catch {}
            }

            return res.status(500).json({
                message:
                    "The upload could not be completed."
            });
        }
    }
);

/* =========================
   ERROR HANDLER
========================= */

app.use(
    (
        error,
        _req,
        res,
        _next
    ) => {

        console.error(
            "SERVER ERROR:",
            error
        );

        if (
            error instanceof
            multer.MulterError
        ) {

            if (
                error.code ===
                "LIMIT_FILE_SIZE"
            ) {

                return res.status(413).json({
                    message:
                        `File is too large. Maximum size is ${MAX_UPLOAD_MB} MB.`
                });
            }

            return res.status(400).json({
                message:
                    error.message
            });
        }

        if (
            error.message ===
                "This file type is not supported." ||

            error.message ===
                "Origin not allowed by CORS."
        ) {

            return res.status(400).json({
                message:
                    error.message
            });
        }

        return res.status(500).json({
            message:
                "Something went wrong on the server."
        });
    }
);

/* =========================
   START SERVER
========================= */

app.listen(
    PORT,
    "0.0.0.0",
    () => {

        console.log(
            `Young Prince backend running on port ${PORT}`
        );

        console.log(
            `Frontend origin: ${FRONTEND_ORIGIN}`
        );

        console.log(
            `Kael configured: ${Boolean(ai)}`
        );

        console.log(
            `Maximum upload size: ${MAX_UPLOAD_MB} MB`
        );
    }
);
