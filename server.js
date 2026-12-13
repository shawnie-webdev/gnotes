/* Project Goldenotes | Inspiration by Ram, Programmed by Roshaun */

require("dotenv").config();

const cookieParser = require('cookie-parser'); // <-- Add this
const express = require("express");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execSync } = require("child_process");
const crypto = require("crypto");
const { createClient } = require("@supabase/supabase-js"); // 1. Import createClient
const OpenAI = require("openai");

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://cqxlnmvmfkylozcdffxf.supabase.co';
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY?.trim();
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
const OPENAI_API_KEY = (process.env.OPENAI_API_KEY || "").trim();
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || process.env.GEMENI_API_KEY || "").trim();

const geminiClient = GEMINI_API_KEY
    ? new OpenAI({
        apiKey: GEMINI_API_KEY,
        baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/"
    })
    : null;

const openAiClient = OPENAI_API_KEY
    ? new OpenAI({ apiKey: OPENAI_API_KEY })
    : null;

const chatClient = geminiClient || openAiClient;

const missingSupabaseConfig = [
    !SUPABASE_ANON_KEY && "SUPABASE_ANON_KEY",
    !SUPABASE_SERVICE_ROLE_KEY && "SUPABASE_SERVICE_ROLE_KEY"
].filter(Boolean);

if (missingSupabaseConfig.length > 0) {
    throw new Error(
        `[config] Missing required environment variable(s): ${missingSupabaseConfig.join(", ")}. ` +
        "Copy .env.example to .env and fill in the values."
    );
}

// Initialize inside block scope to avoid global collision
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

console.log("[INFO]: Server module loading - [server.js]");

const app = express();

// Middleware (Declare body parsers and static assets BEFORE route handlers)
app.use(express.json({ limit: "5mb" }));
app.use(express.urlencoded({ extended: true, limit: "5mb" }));
const publicStatic = express.static("public");
app.use((req, res, next) => {
    // This page must pass through the role-checking route below, not be served directly.
    if (req.path === "/auth/admin/admin-dashboard.html") return next();
    return publicStatic(req, res, next);
});
app.use(cookieParser()); // <-- Add this middleware
app.use('/tinymce', express.static(path.join(__dirname, 'node_modules', 'tinymce')));

const publicDir = path.join(__dirname, "public");
console.log("[server.js] - Public directory at:");
console.log(publicDir);

let logs = []

function log(type, param, message) {
    const append = {
        type : type,
        info : param,
        message : message
    }

    logs.push(append);
}

const PORT = Number(process.env.PORT) || 3000;

function getIP() {
    const interfaces = os.networkInterfaces();

    for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name]) {
            if (iface.family === 'IPv4' && !iface.internal) {
                return iface.address;
            }
        }
    }

    return '127.0.0.1';
}
const localIP = getIP();

function sendErrorPage(res, status, endpoint = res.req?.originalUrl || "unknown", err = null) {
    const info = {
        404: "The file/object was not found, either it was moved, renamed or deleted, or did not exist in the first place",
        401: "The action you are trying to do is unauthorized, the server does not know who you are, logging in might fix this",
        403: "The action you are trying to do is forbidden, you may not have enough permissions to do this",
        429: "You are sending too many requests to the server",

        500: "An error occurred inside the server while processing your request",
        502: "A proxy/gateway server got an invalid response from an upstream server",
        503: "The server might be temporarily overloaded or the service you are trying to use is unavailable"
    };

    const meaning = {
        404: "File/object not found",
        401: "Unauthorized",
        403: "Forbidden",
        429: "Too many requests",

        500: "Internal Server Error",
        502: "Bad Gateway",
        503: "Service temporarily unavailable"
    };

    res.status(status).type('html').send(`
        <!DOCTYPE html>
        <html>
            <head><title>Error ${status}</title></head>
            <body style="font-family: sans-serif; padding: 20px;">
                <h1>HTTP Status Code ${status} - ${meaning[status] || 'Error'}</h1>
                <h3>${info[status] || 'An error occurred.'}</h3>
                <p>More about this error:</p>
                <ul>
                    <li>Endpoint: ${endpoint}</li>
                </ul>
            </body>
        </html>
    `);
}

function sendFileOrError(res, endpoint, raw) {
    const filePath = path.join(publicDir, raw);
    console.log(`[server.js]: Sending file '${filePath}' for endpoint '${endpoint}'`);

    if (!fs.existsSync(filePath)) {
        return sendErrorPage(res, 404, endpoint, new Error(`File not found: ${filePath}`));
    }

    return res.sendFile(filePath, (err) => {
        if (err && !res.headersSent) {
            return sendErrorPage(res, 500, endpoint, err);
        }

        if (!err) {
            console.log(`[server.js]: Served file for ${endpoint}`);
        }
    });
}

// Middleware to log all GET requests and their status codes
app.use((req, res, next) => {
    if (req.method === 'GET') {
        const startTime = Date.now();

        // The 'finish' event fires when the response has fully sent
        res.on('finish', () => {
            const duration = Date.now() - startTime;
            const statusCode = res.statusCode;

            log(
                "info",
                {
                    timeinfo : {
                        'start' : startTime,
                        'end' : duration + startTime,
                        'duration' : duration
                    },
                    endpoint: req.path,             // e.g. "/developers/debug"
                    fullUrl: req.originalUrl,       // e.g. "/developers/debug?ref=nav"
                    params: req.params,             // Route parameters
                    query: req.query,               // Query string parameters (?key=value)
                    statusCode : statusCode,
                    request_type : 'get'
                },
                "get request on endpoint, view info to know more"
            )
        });
    }
    next(); // Pass control to the next route handler
});


const QUIZ_DIFFICULTY_VALUES = new Set(["easy", "medium", "hard", "expert"]);

function normalizeQuizDifficulty(value) {
    if (typeof value !== "string") return "";
    const normalized = value.trim().toLowerCase();
    return QUIZ_DIFFICULTY_VALUES.has(normalized) ? normalized : "";
}

/* === QUIZZES === */
app.get("/quiz", (req, res) => sendFileOrError(res, "/quiz", "student_resources/quiz/index.html"));
app.get("/quiz/make", (req, res) => sendFileOrError(res, "/quiz/make", "student_resources/quiz/make.html"));
app.get("/quiz/answer", (req, res) => {
    if (!req.query.uuid && req.url.includes("?=")) {
        const id = req.url.split("?=")[1]?.split("&")[0];
        if (id) return res.redirect(302, "/quiz/answer?uuid=" + encodeURIComponent(id));
    }
    return sendFileOrError(res, "/quiz/answer", "student_resources/quiz/view.html");
});
app.get("/api/quizzes", async (req, res) => {
    try {
        const { data, error } = await supabaseAdmin.from("quizzes")
            .select("uuid,author,metadata,questions,difficulty,created_on")
            .order("created_on", { ascending: false })
            .limit(200);
        if (error) throw error;

        const quizzes = (data || []).map((quiz) => ({
            uuid: quiz.uuid,
            author: quiz.author,
            metadata: quiz.metadata,
            created_on: quiz.created_on,
            questionCount: Array.isArray(quiz.questions) ? quiz.questions.length : 0,
            difficulty: normalizeQuizDifficulty(quiz.metadata?.difficulty) ||
                normalizeQuizDifficulty(quiz.difficulty) || "medium"
        }));

        res.set("Cache-Control", "no-store");
        return res.json({ quizzes });
    } catch (error) {
        console.error("[quiz] list failed:", error.message);
        return res.status(503).json({ error: "Quizzes are temporarily unavailable." });
    }
});

app.get("/api/quizzes/:uuid", async (req, res) => {
    try {
        const { data, error } = await supabaseAdmin.from("quizzes")
            .select("uuid,author,metadata,questions,difficulty,created_on")
            .eq("uuid", req.params.uuid)
            .maybeSingle();
        if (error) throw error;
        if (!data) return res.status(404).json({ error: "Quiz not found." });

        let user = null;
        const authHeader = req.headers.authorization || "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
        if (token) {
            const { data: authData, error: authError } = await supabase.auth.getUser(token);
            if (!authError) user = authData?.user || null;
        }

        let completion = null;
        if (user) {
            const { data: row, error: completionError } = await supabaseAdmin
                .from("quiz_completions")
                .select("correct_answers,gradable_questions,xp_awarded,completed_at")
                .eq("user_uuid", user.id)
                .eq("quiz_uuid", data.uuid)
                .maybeSingle();
            if (completionError) throw completionError;
            completion = row;
        }

        const questions = (Array.isArray(data.questions) ? data.questions : [])
            .map(({ answer, correct, ...q }) => q);
        const quizDifficulty = normalizeQuizDifficulty(data.metadata?.difficulty) ||
            normalizeQuizDifficulty(data.difficulty) || "medium";

        res.set("Cache-Control", "no-store");
        return res.json({
            quiz: { ...data, difficulty: quizDifficulty, questions },
            completion: completion ? {
                completed: true,
                correct: completion.correct_answers,
                gradable: completion.gradable_questions,
                xpAwarded: completion.xp_awarded,
                completedAt: completion.completed_at
            } : { completed: false }
        });
    } catch (error) {
        console.error("[quiz] read failed:", error.message);
        return res.status(503).json({ error: "Could not load this quiz." });
    }
});

app.get("/api/set-user", async (req, res) => {
    res.set({
        "Cache-Control": "no-store, no-cache, must-revalidate",
    })

    try {
        const authHeader = req.headers.authorization || "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
        if (!token) return res.status(401).json({ error: "Sign in to view your user data." });

        const { data: authData, error: authError } = await supabase.auth.getUser(token);
    } catch (error) {
        console.error("Failed:", error.message);
        return res.status(503).json({ error: "Could not load your user data right now." });
    }
    const [{ data: profile, error: profileError }, { data: completions, error: completionsError }] = await Promise.all([
            supabaseAdmin.from('user-background')
                .select('title')
                .eq('uuid', user.id)
                .maybeSingle(),
        ]);
        if (profileError || completionsError) throw profileError || completionsError;

});

app.get("/api/xp", async (req, res) => {
    res.set({
        "Cache-Control": "no-store, no-cache, must-revalidate",
        "Pragma": "no-cache",
        "Expires": "0",
        "Vary": "Authorization"
    });

    try {
        const authHeader = req.headers.authorization || "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
        if (!token) return res.status(401).json({ error: "Sign in to view your XP." });

        const { data: authData, error: authError } = await supabase.auth.getUser(token);
        const user = authData?.user;
        if (authError || !user) return res.status(401).json({ error: "Your session expired. Please sign in again." });

        const [{ data: profile, error: profileError }, { data: completions, error: completionsError }] = await Promise.all([
            supabaseAdmin.from('user-background')
                .select('xp, title')
                .eq('uuid', user.id)
                .maybeSingle(),

            supabaseAdmin.from('quiz_completions')
                .select('quiz_uuid,correct_answers,gradable_questions,xp_awarded,completed_at')
                .eq('user_uuid', user.id)
                .order('completed_at', { ascending: false })
        ]);
        if (profileError || completionsError) throw profileError || completionsError;

        return res.json({
            xp: Number(profile?.xp || 0),
            title: String(profile?.title || '').trim() || 'No Title',
            completedQuizzes: (completions || []).length,
            completions: (completions || []).map(row => ({
                quizUuid: row.quiz_uuid,
                correct: row.correct_answers,
                gradable: row.gradable_questions,
                xpAwarded: row.xp_awarded,
                completedAt: row.completed_at
            }))
        });
    } catch (error) {
        console.error("[quiz] XP lookup failed:", error.message);
        return res.status(503).json({ error: "Could not load your XP right now." });
    }
});

app.patch("/api/user/title", async (req, res) => {
    res.set("Cache-Control", "no-store");

    try {
        const authHeader = req.headers.authorization || "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
        if (!token) return res.status(401).json({ error: "Sign in to update your title." });

        const { data: authData, error: authError } = await supabase.auth.getUser(token);
        const user = authData?.user;
        if (authError || !user) return res.status(401).json({ error: "Your session expired. Please sign in again." });

        const title = typeof req.body?.title === "string" ? req.body.title.trim().slice(0, 30) : "";
        if (!title) return res.status(400).json({ error: "Enter a title of 1–30 characters." });

        const { count, error } = await supabaseAdmin.from("user-background")
            .update({ title }, { count: "exact" })
            .eq("uuid", user.id);
        if (error) throw error;
        if (count === 0) return res.status(404).json({ error: "Your user profile was not found." });

        return res.json({ title });
    } catch (error) {
        console.error("[profile] Title update failed:", error.message);
        return res.status(503).json({ error: "Could not update your title right now." });
    }
});


app.post("/api/quizzes", async (req, res) => {
    try {
        const authHeader = req.headers.authorization || "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
        if (!token) return res.status(401).json({ error: "Sign in to publish a quiz." });
        const { data: { user }, error: authError } = await supabase.auth.getUser(token);
        if (authError || !user) return res.status(401).json({ error: "Your session expired. Please sign in again." });
        const [{ data: profile, error: profileError }, { data: editors, error: editorError }] = await Promise.all([
            supabaseAdmin.from("user-background").select("rank").eq("uuid", user.id).maybeSingle(),
            supabaseAdmin.from("editors").select("*").eq("user-uuid", user.id).limit(1)
        ]);
        if (profileError || editorError) return res.status(503).json({ error: "Could not verify editor permissions." });
        if (!["Admin", "Moderator"].includes(profile?.rank) && !(editors || []).length) {
            return res.status(403).json({ error: "Editor, Moderator, or Admin access required." });
        }

        const title = typeof req.body?.title === "string" ? req.body.title.trim().slice(0, 150) : "";
        const topic = typeof req.body?.topic === "string" ? req.body.topic.trim().slice(0, 80) : "";
        const description = typeof req.body?.description === "string" ? req.body.description.trim().slice(0, 2000) : "";
        const difficulty = normalizeQuizDifficulty(req.body?.difficulty);
        const questions = req.body?.questions;

        if (!title || !topic || !Array.isArray(questions) || questions.length < 1 || questions.length > 100)
            return res.status(400).json({ error: "Add a title, topic, and between 1 and 100 questions." });
        if (!difficulty) {
            return res.status(400).json({ error: "Choose a quiz difficulty: easy, medium, hard, or expert." });
        }

        const allowed = new Set(["single", "text", "scale", "multiple"]);
        for (const q of questions) {
            if (!q || typeof q.prompt !== "string" || !q.prompt.trim() || !allowed.has(q.type))
                return res.status(400).json({ error: "Every question needs text and a supported question type." });
            if (["single", "multiple"].includes(q.type) && (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 20))
                return res.status(400).json({ error: "Choice questions need 2–20 options." });
            if (q.type === "scale" && (!Number.isFinite(Number(q.min)) || !Number.isFinite(Number(q.max)) || Number(q.max) <= Number(q.min)))
                return res.status(400).json({ error: "Scale questions need a valid minimum and maximum." });
        }
        const metadata = { title, topic, description, difficulty };
        const cleanQuestions = questions.map(q => ({
            prompt: q.prompt.trim().slice(0, 1000), type: q.type,
            ...(["single", "multiple"].includes(q.type) ? {
                options: q.options.map(v => String(v).trim().slice(0, 300)).filter(Boolean),
                answer: Array.isArray(q.answer) ? q.answer.map(String) : [String(q.answer ?? "")]
            } : {}),
            ...(q.type === "scale" ? { min: Number(q.min), max: Number(q.max), minLabel: String(q.minLabel || "").slice(0, 80), maxLabel: String(q.maxLabel || "").slice(0, 80) } : {}),
            ...(q.type === "text" ? { answer: String(q.answer || "").trim().slice(0, 500) } : {})
        }));
        const { data, error } = await supabaseAdmin.from("quizzes")
            .insert({ author: user.id, metadata, difficulty, questions: cleanQuestions })
            .select("uuid,author,metadata,difficulty,created_on").single();
        if (error) throw error;
        return res.status(201).json({ quiz: data });
    } catch (error) {
        console.error("[quiz] publish failed:", error.message);
        return res.status(500).json({ error: "Could not publish quiz." });
    }
});

app.post("/api/quizzes/:uuid/answer", async (req, res) => {
    try {
        const authHeader = req.headers.authorization || "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
        if (!token) return res.status(401).json({ error: "Sign in to submit a quiz and earn XP." });

        const { data: authData, error: authError } = await supabase.auth.getUser(token);
        const user = authData?.user;
        if (authError || !user) return res.status(401).json({ error: "Your session expired. Please sign in again." });

        const { data: quiz, error } = await supabaseAdmin.from("quizzes")
            .select("uuid,questions")
            .eq("uuid", req.params.uuid)
            .maybeSingle();
        if (error) throw error;
        if (!quiz) return res.status(404).json({ error: "Quiz not found." });

        const submitted = req.body?.answers || [];
        if (!Array.isArray(submitted)) return res.status(400).json({ error: "Answers must be submitted as a list." });

        let correct = 0, gradable = 0;
        const questionResults = [];
        for (let i = 0; i < (Array.isArray(quiz.questions) ? quiz.questions.length : 0); i++) {
            const q = quiz.questions[i];
            const rawExpected = Array.isArray(q.answer) ? q.answer : [q.answer ?? ""];
            const expected = rawExpected.map(v => String(v).trim().toLowerCase()).filter(Boolean).sort();
            const actualValue = submitted[i];
            const actualValues = (Array.isArray(actualValue) ? actualValue : [actualValue ?? ""])
                .map(v => String(v).trim()).filter(Boolean);
            const actual = actualValues.map(v => v.toLowerCase()).sort();
            const isGradable = ["single", "multiple", "text"].includes(q.type) && expected.length > 0;
            const isCorrect = isGradable && expected.length === actual.length &&
                expected.every((v, n) => v === actual[n]);

            if (isGradable) {
                gradable++;
                if (isCorrect) correct++;
            }

            // Correct answers are returned only after an authenticated submission.
            questionResults.push({
                questionIndex: i,
                prompt: String(q.prompt || "Question " + (i + 1)),
                gradable: isGradable,
                correct: isGradable ? isCorrect : null,
                submittedAnswer: Array.isArray(actualValue) ? actualValues : String(actualValue ?? "").trim(),
                correctAnswer: isGradable ? (Array.isArray(q.answer) ? q.answer : q.answer) : null
            });
        }

        const xpForThisAttempt = correct * 10;
        const { data: awardRows, error: awardError } = await supabaseAdmin.rpc("award_quiz_completion", {
            p_user_uuid: user.id,
            p_quiz_uuid: quiz.uuid,
            p_correct_answers: correct,
            p_gradable_questions: gradable,
            p_xp_awarded: xpForThisAttempt
        });
        if (awardError) throw awardError;

        const award = Array.isArray(awardRows) ? awardRows[0] : awardRows;
        if (!award) throw new Error("XP award function returned no result.");

        return res.json({
            correct,
            gradable,
            total: quiz.questions.length,
            awarded: Boolean(award.awarded),
            xpAwarded: Number(award.xp_awarded || 0),
            xpTotal: Number(award.xp_total || 0),
            xpPerCorrectAnswer: 10,
            alreadyCompleted: !award.awarded,
            questionResults,
            message: gradable
                ? (award.awarded ? "Your answers have been checked and your XP has been added." : "Your answers have been checked. You already earned XP for this quiz, so this attempt did not add more.")
                : "Your answers have been checked, but this quiz has no automatically gradable questions."
        });
    } catch (error) {
        console.error("[quiz] answer failed:", error.message);
        return res.status(500).json({ error: "Could not check your answers." });
    }
});

/* ===---===---=== ENDPOINTS ===---===---=== */

app.get("/", (req, res) => sendFileOrError(res, '/', 'homepage/index.html'));
app.get("/credits", (req, res) => sendFileOrError(res, '/credits', 'credits.html'));

app.get("/login.html", (req, res) => sendFileOrError(res, '/login.html', 'auth/login.html'));
app.get("/login", (req, res) => sendFileOrError(res, '/login', 'auth/login.html'));
app.get("/signup", (req, res) => sendFileOrError(res, '/signup', 'auth/signup.html'));
app.get("/dashboard", (req, res) => sendFileOrError(res, '/dashboard', 'auth/dashboard.html'));
app.get("/dashboard/view/user", (req, res) => sendFileOrError(res, '/dashboard/view/user', 'auth/view-other.html'));
app.get("/dashboard/settings", (req, res) => sendFileOrError(res, '/dashboard/settings', 'auth/settings.html'));
app.get("/settings", (req, res) => res.redirect(301, "/dashboard/settings"));

app.get("/corkboard", (req, res) => sendFileOrError(res, '/corkboard', 'corkboard/join.html'));
app.get("/corkboard/help", (req, res) => sendFileOrError(res, '/corkboard/help', 'corkboard/help.html'));
app.get("/corkboard/join", (req, res) => sendFileOrError(res, '/corkboard/join', 'corkboard/main.html'));
app.get("/corkboard/new", (req, res) => res.redirect(301, "/corkboard"));


app.get("/study", (req, res) => sendFileOrError(res, '/study', 'study/course-list.html'));
app.get("/study/new-topic", (req, res) => sendFileOrError(res, '/study/new-topic', 'study/courses/newtopic.html'));
app.get("/study/new-class", (req, res) => sendFileOrError(res, '/study/new-class', 'study/courses/newclass.html'));
app.get("/study/new-category", (req, res) => res.redirect(301, '/study/new-class'));
app.get("/study/newclass", (req, res) => res.redirect(301, '/study/new-class'));
app.get("/study/view", (req, res) => sendFileOrError(res, '/study/view', 'study/courses/viewtopic.html'));
app.get("/study/advanced-topics", (req, res) => sendFileOrError(res, '/study/advanced-topics', 'study/courses/advanced-topics.html'));
app.get("/study/new-advanced", (req, res) => sendFileOrError(res, '/study/new-advanced', 'study/courses/new-advanced.html'));

// Serve PDFs inline and support HTTP byte ranges used by browser PDF viewers.
app.get("/documents/view/:id", async (req, res) => {
    try {
        const { data: document, error } = await supabaseAdmin
            .from("documents")
            .select("id,file_url,name,moderation_status")
            .eq("id", req.params.id)
            .maybeSingle();

        if (error) throw error;
        if (!document) return res.status(404).send("Document not found.");
        if (!document.file_url) return res.status(404).send("Document file is unavailable.");

        // Only proxy files from this project's Supabase Storage host.
        let fileUrl;
        try {
            fileUrl = new URL(document.file_url);
        } catch {
            return res.status(502).send("The stored document URL is invalid.");
        }
        if (fileUrl.protocol !== "https:" || fileUrl.hostname !== "cqxlnmvmfkylozcdffxf.supabase.co") {
            return res.status(502).send("The stored document URL is not an approved storage URL.");
        }

        const upstream = await fetch(fileUrl, {
            headers: req.headers.range ? { Range: req.headers.range } : {}
        });
        if (![200, 206].includes(upstream.status) || !upstream.body) {
            console.error("[documents/view] Storage returned:", upstream.status);
            return res.status(502).send("Supabase Storage could not retrieve this document.");
        }

        const contentType = (upstream.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
        if (contentType && contentType !== "application/pdf" && contentType !== "application/octet-stream") {
            return res.status(415).send("This file is not stored as a PDF.");
        }

        const fileBuffer = Buffer.from(await upstream.arrayBuffer());
        // A full response must begin with the PDF signature. Partial responses may not.
        if (upstream.status === 200 && !fileBuffer.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
            console.error("[documents/view] Stored object is not a PDF:", document.id);
            return res.status(415).send("The stored file is not a valid PDF.");
        }

        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", 'inline; filename="document.pdf"');
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "private, max-age=300");
        res.setHeader("Accept-Ranges", "bytes");

        const contentRange = upstream.headers.get("content-range");
        if (contentRange) res.setHeader("Content-Range", contentRange);
        const contentLength = upstream.headers.get("content-length");
        if (contentLength) res.setHeader("Content-Length", contentLength);

        return res.status(upstream.status).end(fileBuffer);
    } catch (error) {
        console.error("[documents/view] Failed:", error.message);
        if (!res.headersSent) return res.status(500).send("Unable to open this document.");
        return res.end();
    }
});

app.get("/documents", (req, res) => sendFileOrError(res, '/documents', 'documents/viewer.html'));
app.get("/documents/add", (req, res) => sendFileOrError(res, '/documents/add', 'documents/filesupload.html'));
app.get("/calendar", (req, res) => sendFileOrError(res, '/calendar', 'calendar/index.html'));
app.get("/calendar/new", (req, res) => sendFileOrError(res, '/calendar/new', 'calendar/new.html'));

app.get("/announcement/view", (req, res) => sendFileOrError(res, '/announcement/view', '/announcement/view.html'));

app.get("/public", (req, res) => res.redirect("/"));

app.get("/man-page/index.html", (req, res) => sendFileOrError(res, '/man-page/index.html', 'man-page/index.html'));
// Keep the dashboard's existing navigation URL mapped to the protected route.
app.get("/admin-dashboard.html", (req, res) => res.redirect(302, "/auth/admin/admin-dashboard.html"));

app.get("/student_resources/task.html", (req, res) => sendFileOrError(res, '/student_resources/task', 'student_resources/task.html'));
app.get("/student_resources/index.html", (req, res) => sendFileOrError(res, '/student_resources/index', 'student_resources/index.html'));
app.get("/student_resources/make.html", (req, res) => sendFileOrError(res, '/student_resources/make', 'student_resources/make.html'));
app.get("/student_resources/view.html", (req, res) => sendFileOrError(res, '/student_resources/view', 'student_resources/view.html'));
app.get("/student_resources/user.html", (req, res) => sendFileOrError(res, '/student_resources/user_feature/user', 'student_resources/user_feature/user.html'));


app.get('/auth/admin/admin-dashboard.html', (req, res) => {
    // The HTML shell contains no privileged data. The dashboard client obtains a
    // Supabase access token and every data/action request is verified by the API.
    // Browser navigation cannot attach a Supabase bearer token, so requiring one
    // on this GET caused valid admins to receive "Unauthorized: No session token".
    res.set('Cache-Control', 'no-store');
    return sendFileOrError(res, '/admin-dashboard', 'auth/admin/admin-dashboard.html');
});

app.get("/developers/debug", async (req, res) => {
    sendFileOrError(res, "/developers/debug", 'developers/debug.html');
});

const ALLOWED_UUIDS = [
    "b7b67983-9547-4290-ba95-65e7e7794ed1",
    "2d0c79c4-e038-49a2-9f68-12c763d23f8a"
];

// Initialize Supabase Admin Client using the SERVICE ROLE KEY
const supabaseAdmin = createClient(
    SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY
);

// Public, read-only endpoint for the homepage release label.
// Keep site_settings private; only expose the two fields intended for visitors.
app.get("/api/public-version", async (req, res) => {
    try {
        const { data, error } = await supabaseAdmin
            .from("site_settings")
            .select("value")
            .eq("key", "website_version")
            .maybeSingle();
        if (error) throw error;

        const saved = data?.value && typeof data.value === "object" ? data.value : {};
        const version = typeof saved.version === "string" &&
            /^\d+\.\d+$/.test(saved.version) ? saved.version : null;
        const build = typeof saved.build === "string" ? saved.build.trim().slice(0, 120) : "";

        res.set("Cache-Control", "no-store");
        return res.json({ version, build });
    } catch (error) {
        console.error("[website-version] public lookup failed:", error.message);
        return res.status(503).json({ error: "Website version is temporarily unavailable." });
    }
});

const CORKBOARD_STICKER_BUCKET = "corkboard-stickers";
const CORKBOARD_STICKER_LIMIT = 3.5 * 1024 * 1024;
const CORKBOARD_STICKER_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

// Provision the shared public image bucket through Supabase Storage's supported
// admin API. Never write directly to storage.buckets from SQL.
async function ensureCorkboardStickerBucket() {
    const { data: buckets, error: listError } = await supabaseAdmin.storage.listBuckets();
    if (listError) throw new Error("Could not inspect Supabase Storage buckets: " + listError.message);

    const existing = (buckets || []).find(bucket => bucket.name === CORKBOARD_STICKER_BUCKET);
    if (existing) {
        if (!existing.public) {
            const { error: updateError } = await supabaseAdmin.storage.updateBucket(CORKBOARD_STICKER_BUCKET, {
                public: true,
                fileSizeLimit: CORKBOARD_STICKER_LIMIT,
                allowedMimeTypes: CORKBOARD_STICKER_TYPES
            });
            if (updateError) throw new Error("Could not configure the sticker bucket: " + updateError.message);
        }
        return;
    }

    const { error: createError } = await supabaseAdmin.storage.createBucket(CORKBOARD_STICKER_BUCKET, {
        public: true,
        fileSizeLimit: CORKBOARD_STICKER_LIMIT,
        allowedMimeTypes: CORKBOARD_STICKER_TYPES
    });
    if (createError) throw new Error("Could not create the sticker bucket: " + createError.message);
    console.log("[corkboard] Created Supabase Storage bucket:", CORKBOARD_STICKER_BUCKET);
}

const STUDY_CATEGORY_IMAGE_BUCKET = "study-category-images";
const STUDY_CATEGORY_IMAGE_LIMIT = 3.5 * 1024 * 1024;
const STUDY_CATEGORY_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

async function ensureStudyCategoryImageBucket() {
    const { data: buckets, error: listError } = await supabaseAdmin.storage.listBuckets();
    if (listError) throw new Error("Could not inspect Supabase Storage buckets: " + listError.message);

    const existing = (buckets || []).find(bucket => bucket.name === STUDY_CATEGORY_IMAGE_BUCKET);
    if (existing) {
        const { error: updateError } = await supabaseAdmin.storage.updateBucket(STUDY_CATEGORY_IMAGE_BUCKET, {
            public: true,
            fileSizeLimit: STUDY_CATEGORY_IMAGE_LIMIT,
            allowedMimeTypes: STUDY_CATEGORY_IMAGE_TYPES
        });
        if (updateError) throw new Error("Could not configure the classification image bucket: " + updateError.message);
        return;
    }

    const { error: createError } = await supabaseAdmin.storage.createBucket(STUDY_CATEGORY_IMAGE_BUCKET, {
        public: true,
        fileSizeLimit: STUDY_CATEGORY_IMAGE_LIMIT,
        allowedMimeTypes: STUDY_CATEGORY_IMAGE_TYPES
    });
    if (createError) throw new Error("Could not create the classification image bucket: " + createError.message);
    console.log("[study] Created Supabase Storage bucket:", STUDY_CATEGORY_IMAGE_BUCKET);
}

/**
 * Profanity moderation: APILayer when configured, local bad-words fallback otherwise.
 */
const badWordsModule = require("bad-words");
// bad-words v4 may expose the class as a named export rather than module.exports.
const BadWordsFilter =
    (badWordsModule && typeof badWordsModule.Filter === "function" && badWordsModule.Filter) ||
    (badWordsModule && typeof badWordsModule.default === "function" && badWordsModule.default) ||
    (typeof badWordsModule === "function" && badWordsModule);

let localProfanityFilter = null;
if (typeof BadWordsFilter === "function") {
    localProfanityFilter = new BadWordsFilter();
} else {
    console.error("[moderation] Unsupported bad-words export shape; using built-in fallback word matcher.");
}

// Minimal fallback keeps startup alive if the dependency's export shape changes.
const fallbackProfanityPattern = /\b(fuck(?:er|ing|ed|s)?|shit(?:ty|s)?|bitch(?:es)?|asshole|bastard|damn|hell|crap)\b/i;

// URLs are data, not prose. Exclude domains, paths, query strings, and encoded
// redirect targets from profanity detection (e.g. Messenger links to Google Drive).
const moderationUrlPattern = /(?:https?:\/\/|www\.)[^\s<>]+|\b(?:[a-z0-9-]+\.)+(?:com|net|org|edu|gov|io|co|ly|me|app|dev|ph)(?:\/[^\s<>]*)?/gi;

async function checkProfanity(text) {
    const input = String(text ?? "");
    if (!input.trim()) return { bad_words_total: 0, bad_words_list: [], censored_content: input, provider: "none" };

    const moderationInput = input.replace(moderationUrlPattern, " ").trim();
    // A post consisting only of links should never be flagged or recorded as profanity.
    if (!moderationInput) {
        return { bad_words_total: 0, bad_words_list: [], censored_content: input, provider: "url-excluded" };
    }

    if (process.env.APILAYER_API_KEY) {
        try {
            const response = await fetch("https://api.apilayer.com/bad_words?censor_character=*", {
                method: "POST",
                headers: { apikey: process.env.APILAYER_API_KEY, "Content-Type": "text/plain" },
                body: moderationInput,
                signal: AbortSignal.timeout(5000)
            });
            if (!response.ok) throw new Error("APILayer returned HTTP " + response.status);
            const result = await response.json();
            if (typeof result.censored_content === "string" && Number.isFinite(Number(result.bad_words_total))) {
                return {
                    ...result,
                    censored_content: Number(result.bad_words_total) > 0 ? result.censored_content : input,
                    provider: "apilayer"
                };
            }
            throw new Error("APILayer returned an unexpected response format");
        } catch (error) {
            console.error("[moderation] APILayer failed; using local filter:", error.message);
        }
    }

    const flagged = localProfanityFilter
        ? localProfanityFilter.isProfane(moderationInput)
        : fallbackProfanityPattern.test(moderationInput);
    return {
        bad_words_total: flagged ? 1 : 0,
        bad_words_list: flagged ? ["profanity"] : [],
        censored_content: flagged
            ? (localProfanityFilter ? localProfanityFilter.clean(input) : input.replace(fallbackProfanityPattern, (match) => "*".repeat(match.length)))
            : input,
        provider: "local"
    };
}

async function incrementProfanityCount(userId, amount = 1, sentence = "") {
    if (!userId || amount < 1) return;
    const { data: userBg, error: readError } = await supabaseAdmin
        .from("user-background").select('"profanity-count", "curse-senetences-said"').eq("uuid", userId).maybeSingle();
    if (readError) throw readError;
    if (!userBg) throw new Error("User background profile not found.");
    const currentCount = Number(userBg["profanity-count"] || 0);
    const sentences = Array.isArray(userBg["curse-senetences-said"]) ? userBg["curse-senetences-said"] : [];
    const trimmedSentence = String(sentence || "").trim().slice(0, 2000);
    const updates = { "profanity-count": currentCount + amount };
    if (trimmedSentence) updates["curse-senetences-said"] = [...sentences, trimmedSentence].slice(-500);
    const { error: updateError } = await supabaseAdmin
        .from("user-background").update(updates).eq("uuid", userId);
    if (updateError) throw updateError;
}

async function appendCurseSentence(userId, sentence) {
    if (!userId || !String(sentence || "").trim()) return;
    const { data: userBg, error: readError } = await supabaseAdmin
        .from("user-background").select('"curse-senetences-said"').eq("uuid", userId).maybeSingle();
    if (readError) throw readError;
    if (!userBg) throw new Error("User background profile not found.");
    const sentences = Array.isArray(userBg["curse-senetences-said"]) ? userBg["curse-senetences-said"] : [];
    const { error } = await supabaseAdmin.from("user-background")
        .update({ "curse-senetences-said": [...sentences, String(sentence).trim().slice(0, 2000)].slice(-500) })
        .eq("uuid", userId);
    if (error) throw error;
}

app.post("/api/study-categories", async (req, res) => {
    try {
        const authorization = req.headers.authorization || "";
        const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
        if (!token) return res.status(401).json({ error: "Sign in to create a classification." });

        const { data: { user }, error: authError } = await supabase.auth.getUser(token);
        if (authError || !user) return res.status(401).json({ error: "Your session has expired. Please sign in again." });

        const [{ data: profile, error: profileError }, { data: editorEntries, error: editorError }] = await Promise.all([
            supabaseAdmin.from("user-background").select("rank").eq("uuid", user.id).maybeSingle(),
            supabaseAdmin.from("editors").select("user-uuid").eq("user-uuid", user.id).limit(1)
        ]);
        if (profileError || editorError) return res.status(503).json({ error: "Could not verify your permissions." });

        const isStaff = ["Admin", "Moderator"].includes(profile?.rank);
        const isEditor = Array.isArray(editorEntries) && editorEntries.length > 0;
        if (!isStaff && !isEditor) {
            return res.status(403).json({ error: "Editor, Moderator, or Admin access required." });
        }

        const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
        const description = typeof req.body?.description === "string" ? req.body.description.trim() : "";
        if (!name || name.length > 80) return res.status(400).json({ error: "Enter a classification name up to 80 characters." });
        if (!description || description.length > 300) return res.status(400).json({ error: "Enter a description up to 300 characters." });

        const moderatedText = [name, description].join(" ");
        const moderation = await checkProfanity(moderatedText);
        if (Number(moderation.bad_words_total || 0) > 0) {
            await incrementProfanityCount(user.id, Number(moderation.bad_words_total) || 1, moderatedText);
            return res.status(422).json({ flagged: true, error: "This classification cannot be posted." });
        }

        let imagePath = null;
        const imageBase64 = typeof req.body?.imageBase64 === "string" ? req.body.imageBase64 : "";
        const imageMime = typeof req.body?.imageMime === "string" ? req.body.imageMime : "";

        if (imageBase64) {
            if (!STUDY_CATEGORY_IMAGE_TYPES.includes(imageMime)) {
                return res.status(400).json({ error: "Choose a supported image type." });
            }

            const imageBuffer = Buffer.from(imageBase64, "base64");
            if (!imageBuffer.length || imageBuffer.length > STUDY_CATEGORY_IMAGE_LIMIT) {
                return res.status(400).json({ error: "The image must be 3.5 MB or smaller." });
            }

            const extension = ({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" })[imageMime];
            imagePath = `${user.id}/${crypto.randomUUID()}.${extension}`;

            const { error: uploadError } = await supabaseAdmin.storage
                .from(STUDY_CATEGORY_IMAGE_BUCKET)
                .upload(imagePath, imageBuffer, {
                    cacheControl: "3600",
                    contentType: imageMime,
                    upsert: false
                });
            if (uploadError) {
                console.error("[study] Classification image upload failed:", uploadError.message);
                return res.status(500).json({ error: "Could not upload the classification image." });
            }
        }

        const record = imagePath
            ? { name, description, image_path: imagePath }
            : { name, description };
        let insertError;
        const insertion = await supabaseAdmin.from("study_category").insert([record]);
        insertError = insertion.error;

        if (["42703", "PGRST204"].includes(insertError?.code)) {
            if (imagePath) await supabaseAdmin.storage.from(STUDY_CATEGORY_IMAGE_BUCKET).remove([imagePath]);
            const fallback = await supabaseAdmin.from("study_category").insert([{ name, description }]);
            insertError = fallback.error;
        }

        if (insertError) {
            if (imagePath) await supabaseAdmin.storage.from(STUDY_CATEGORY_IMAGE_BUCKET).remove([imagePath]);
            console.error("[study] Classification insert failed:", insertError.message);
            return res.status(500).json({ error: "Could not create the classification." });
        }

        return res.status(201).json({ success: true });
    } catch (error) {
        console.error("[study] Classification creation failed:", error);
        return res.status(503).json({ error: "Classification creation is temporarily unavailable." });
    }
});

app.post("/api/tasks", async (req, res) => {
    try {
        const authorization = req.headers.authorization || "";
        const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
        if (!token) return res.status(401).json({ error: "Sign in to create a task." });

        const { data: { user }, error: authError } = await supabase.auth.getUser(token);
        if (authError || !user) return res.status(401).json({ error: "Your session has expired. Please sign in again." });

        const { data: profile, error: profileError } = await supabaseAdmin
            .from("user-background")
            .select("rank")
            .eq("uuid", user.id)
            .maybeSingle();
        if (profileError) {
            console.error("[tasks] Rank lookup failed:", profileError.message);
            return res.status(503).json({ error: "Could not verify your permissions." });
        }

        const { data: editorEntries, error: editorError } = await supabaseAdmin
            .from("editors")
            .select("*")
            .eq("user-uuid", user.id)
            .limit(1);
        if (editorError) {
            console.error("[tasks] Editor lookup failed:", editorError.message);
            return res.status(503).json({ error: "Could not verify your permissions." });
        }

        const isStaff = ["Admin", "Moderator"].includes(profile?.rank);
        const isEditor = Array.isArray(editorEntries) && editorEntries.length > 0;
        if (!isStaff && !isEditor) {
            return res.status(403).json({ error: "Editor, Moderator, or Admin access required." });
        }

        const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
        const subject = typeof req.body?.subject === "string" ? req.body.subject.trim() : "";
        const description = typeof req.body?.description === "string" ? req.body.description.trim() : "";
        if (!title || title.length > 150 || !subject || subject.length > 100 || description.length > 2000) {
            return res.status(400).json({ error: "Enter a task name and subject within the allowed lengths." });
        }

        const moderatedText = [title, description, subject].join(" ");
        const moderation = await checkProfanity(moderatedText);
        const flagged = Number(moderation.bad_words_total || 0) > 0;
        if (flagged) {
            await incrementProfanityCount(user.id, Number(moderation.bad_words_total) || 1, moderatedText);
            return res.status(422).json({ flagged: true, error: "This task cannot be posted." });
        }

        const record = {
            author: user.user_metadata?.username || user.email || "Anonymous",
            subject: { name: subject },
            name: title,
            data: description
        };
        const { error: insertError } = await supabaseAdmin
            .from("tasks")
            .insert([record]);
        if (insertError) {
            console.error("[tasks] Insert failed:", insertError.message);
            return res.status(500).json({ error: "Could not save the task." });
        }

        return res.status(201).json({ success: true });
    } catch (error) {
        console.error("[tasks] Creation failed:", error);
        return res.status(503).json({ error: "Task creation is temporarily unavailable." });
    }
});

app.get("/api/tasks", async (req, res) => {
    try {
        let { data: tasks, error } = await supabaseAdmin
            .from("tasks")
            .select("*")
            .order("created_at", { ascending: false });

        if (error && /created_at/i.test(error.message || "")) {
            ({ data: tasks, error } = await supabaseAdmin.from("tasks").select("*"));
        }
        if (error) {
            console.error("[tasks] List failed:", error.message);
            return res.status(503).json({ error: "Could not load tasks." });
        }

        const publicTasks = (tasks || []).map((task) => ({
            id: task.id,
            author: task.author,
            subject: task.subject,
            name: task.name,
            data: task.data,
            completed: task.completed === true,
            created_at: task.created_at
        }));
        return res.json({ tasks: publicTasks });
    } catch (error) {
        console.error("[tasks] List request failed:", error);
        return res.status(503).json({ error: "Could not load tasks." });
    }
});

app.post("/api/tasks/manage", async (req, res) => {
    try {
        const authorization = req.headers.authorization || "";
        const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
        if (!token) return res.status(401).json({ error: "Sign in to manage tasks." });

        const { data: { user }, error: authError } = await supabase.auth.getUser(token);
        if (authError || !user) return res.status(401).json({ error: "Your session has expired. Please sign in again." });

        const [{ data: profile, error: profileError }, { data: editorEntries, error: editorError }] = await Promise.all([
            supabaseAdmin.from("user-background").select("rank").eq("uuid", user.id).maybeSingle(),
            supabaseAdmin.from("editors").select("*").eq("user-uuid", user.id).limit(1)
        ]);
        if (profileError || editorError) {
            console.error("[tasks] Management permission lookup failed:", profileError?.message || editorError?.message);
            return res.status(503).json({ error: "Could not verify your permissions." });
        }

        const allowed = ["Admin", "Moderator"].includes(profile?.rank) ||
            (Array.isArray(editorEntries) && editorEntries.length > 0);
        if (!allowed) return res.status(403).json({ error: "Editor, Moderator, or Admin access required." });

        const { id, action, completed } = req.body || {};
        if (!(typeof id === "string" && id.trim()) && !(typeof id === "number" && Number.isFinite(id))) {
            return res.status(400).json({ error: "A task ID is required." });
        }
        if (action !== "delete" && !(action === "complete" && typeof completed === "boolean")) {
            return res.status(400).json({ error: "Choose a valid task action." });
        }

        const query = action === "delete"
            ? supabaseAdmin.from("tasks").delete().eq("id", id)
            : supabaseAdmin.from("tasks").update({ completed }).eq("id", id);
        const { data, error } = await query.select("id");
        if (error) {
            console.error("[tasks] Management action failed:", error.message);
            return res.status(500).json({ error: "Could not update the task. Check that the tasks table has a completed column." });
        }
        if (!data?.length) return res.status(404).json({ error: "Task not found." });
        return res.json({ success: true });
    } catch (error) {
        console.error("[tasks] Management request failed:", error);
        return res.status(503).json({ error: "Task management is temporarily unavailable." });
    }
});

// Record a successfully published study guide and award contributor milestones.
app.post("/api/study-guides/contribution", async (req, res) => {
    try {
        const authorization = req.headers.authorization || "";
        const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
        if (!token) return res.status(401).json({ error: "Sign in to receive contributor badges." });
        const { data: { user }, error: authError } = await supabase.auth.getUser(token);
        if (authError || !user) return res.status(401).json({ error: "Your session expired. Please sign in again." });

        const studyId = req.body?.studyId;
        if (!(typeof studyId === "string" || typeof studyId === "number") || !String(studyId).trim())
            return res.status(400).json({ error: "A saved study guide ID is required." });

        const [{ data: profile, error: profileError }, { data: editors, error: editorError }] = await Promise.all([
            supabaseAdmin.from("user-background").select("rank").eq("uuid", user.id).maybeSingle(),
            supabaseAdmin.from("editors").select("user-uuid").eq("user-uuid", user.id).limit(1)
        ]);
        if (profileError || editorError) return res.status(503).json({ error: "Could not verify contributor permissions." });
        if (![ "Admin", "Moderator" ].includes(profile?.rank) && !(editors || []).length)
            return res.status(403).json({ error: "Editor access is required to earn study guide contributor badges." });

        const { data: guide, error: guideError } = await supabaseAdmin.from("study")
            .select("id").eq("id", studyId).maybeSingle();
        if (guideError) return res.status(503).json({ error: "Could not verify the saved study guide." });
        if (!guide) return res.status(404).json({ error: "Study guide not found." });

        const { error: contributionError } = await supabaseAdmin.from("study_guide_contributions")
            .insert({ user_uuid: user.id, study_id: String(studyId) });
        if (contributionError && contributionError.code !== "23505") {
            console.error("[study-guides] Contribution record failed:", contributionError.message);
            return res.status(503).json({ error: "Your guide was saved, but contributor progress could not be recorded yet." });
        }

        const { count, error: countError } = await supabaseAdmin.from("study_guide_contributions")
            .select("id", { count: "exact", head: true }).eq("user_uuid", user.id);
        if (countError) return res.status(503).json({ error: "Your guide was saved, but contributor progress could not be counted." });

        const milestones = [
            { count: 1, slug: "guide-first-steps" },
            { count: 5, slug: "guide-knowledge-sharer" },
            { count: 10, slug: "guide-pro" },
            { count: 25, slug: "guide-golden-educator" }
        ];
        const earned = [];
        for (const milestone of milestones.filter(item => count >= item.count)) {
            const { error: awardError } = await supabaseAdmin.from("user_badges").insert({
                user_uuid: user.id, badge_slug: milestone.slug, awarded_by: user.id,
                note: "Automatically earned by publishing " + milestone.count + " study guide contribution milestone."
            });
            if (!awardError) earned.push(milestone.slug);
            else if (awardError.code !== "23505") console.error("[study-guides] Badge award failed:", milestone.slug, awardError.message);
        }
        return res.json({ success: true, contributionCount: count || 0, awarded: earned });
    } catch (error) {
        console.error("[study-guides] Contribution processing failed:", error);
        return res.status(500).json({ error: "Could not update study guide contributor progress." });
    }
});

app.post("/api/moderate-text", async (req, res) => {
    try {
        const authorization = req.headers.authorization || "";
        const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
        if (!token) return res.status(401).json({ error: "Sign in to post content." });
        const { data: { user }, error: authError } = await supabase.auth.getUser(token);
        if (authError || !user) return res.status(401).json({ error: "Your session has expired. Please sign in again." });
        if (typeof req.body?.text !== "string") return res.status(400).json({ error: "A text value is required." });

        const result = await checkProfanity(req.body.text);
        const flagged = Number(result.bad_words_total || 0) > 0;

        // Editing checks are read-only. Only record a violation after the client
        // confirms the exact same text is still current.
        if (flagged && req.body.recordViolation === true) {
            await incrementProfanityCount(user.id, Number(result.bad_words_total) || 1, req.body.text);
        }
        return res.status(200).json({ flagged, censoredText: result.censored_content, provider: result.provider || "unknown" });
    } catch (error) {
        console.error("[moderation] Text check failed:", error);
        return res.status(503).json({ error: "Content moderation is temporarily unavailable. Please try again." });
    }
});

/**
 * Database webhook supports both the current corkboard schema (text/userid)
 * and legacy payloads (content/user_id).
 */
app.post("/api/profanity-webhook", async (req, res) => {
    try {
        const { record } = req.body || {};
        const text = record?.text ?? record?.content;
        const userId = record?.userid ?? record?.user_id;
        if (typeof text !== "string" || !text.trim() || !userId) {
            return res.status(200).json({ success: true, skipped: true, reason: "No supported text/user fields" });
        }
        const result = await checkProfanity(text);
        const badWordsTotal = Number(result.bad_words_total || 0);
        if (badWordsTotal <= 0) return res.status(200).json({ success: true, flagged: false });
        await incrementProfanityCount(userId, badWordsTotal, text);
        const field = typeof record.text === "string" ? "text" : "content";
        const { error: noteError } = await supabaseAdmin.from("notes")
            .update({ [field]: result.censored_content }).eq("id", record.id);
        if (noteError) throw noteError;
        return res.status(200).json({ success: true, flagged: true, provider: result.provider });
    } catch (error) {
        console.error("[moderation] Database webhook failed:", error);
        return res.status(500).send("Webhook handler error");
    }
});
/**
 * POST /auth/searchusers?query=pattern
 * Alternatively supports passing { "query": "pattern" } in the JSON body
 */
app.post('/auth/searchusers', async (req, res) => {
    console.log("searchusers request detected");
    try {
        // 1. Extract query from URL query string or request body
        const searchQuery = req.query.query || req.body?.query;

        if (!searchQuery) {
            console.log("searchusers request fail, bad body");
            return res.status(400).json({ error: 'Search query parameter is required.' });
        }

        // 2. Query Supabase Auth Admin API
        const { data, error } = await supabaseAdmin.auth.admin.listUsers({
            page: 1,
            perPage: 50,
            query: String(searchQuery)
        });

        if (error) {
            console.error('Supabase Admin Error:', error.message);
            return res.status(500).json({ error: error.message });
        }

        const q = String(searchQuery).toLowerCase();

        // 3. Safely filter and sanitize returned fields
        const sanitizedUsers = data.users
            .filter(user => {
                const emailMatch = user.email?.toLowerCase().includes(q);
                const usernameMatch = user.user_metadata?.username?.toLowerCase().includes(q);
                return emailMatch || usernameMatch;
            })
            .map(user => ({
                id: user.id,
                email: user.email,
                user_metadata: user.user_metadata,
                created_at: user.created_at
            }));

        return res.status(200).json({
            count: sanitizedUsers.length,
            users: sanitizedUsers
        });

    } catch (err) {
        console.error('Server Error:', err);
        return res.status(500).json({ error: 'Internal server error' });
    }
});

app.post('/auth/getuser', async (req, res) => {
    try {
        const userId = req.body?.id || req.query?.id

        if (!userId) {
            return res.status(400).json({ error: 'User ID is required.' })
        }

        // Retrieve user directly from Supabase Auth via Admin API
        const { data: { user }, error } = await supabaseAdmin.auth.admin.getUserById(userId)

        if (error || !user) {
            return res.status(404).json({ error: 'User not found.' })
        }

        const [{ data: badgeRows, error: badgeError }, { data: backgroundProfile, error: profileError }] = await Promise.all([
            supabaseAdmin
                .from("user_badges")
                .select("id,badge_slug,awarded_at,note,badge_catalog(slug,name,description,icon_path)")
                .eq("user_uuid", userId)
                .order("awarded_at", { ascending: false }),
            supabaseAdmin
                .from("user-background")
                .select("title")
                .eq("uuid", userId)
                .maybeSingle()
        ]);
        if (badgeError) console.error("[auth/getuser] Badge lookup failed:", badgeError.message);
        if (profileError) console.error("[auth/getuser] Profile lookup failed:", profileError.message);

        const title = String(backgroundProfile?.title || '').trim() || 'No Title';

        // Return safe profile data plus public badge and title display information.
        return res.status(200).json({
            user: {
                id: user.id,
                email: user.email,
                username: user.user_metadata?.username || user.email.split('@')[0],
                user_metadata: user.user_metadata,
                created_at: user.created_at,
                title,
                profile: { title },
                badges: (badgeRows || []).map(row => ({ ...row.badge_catalog, awarded_at: row.awarded_at, note: row.note }))
            }
        })
    } catch (err) {
        console.error('Error getting user by ID:', err)
        return res.status(500).json({ error: 'Internal server error.' })
    }
})

app.post("/developers/post", async (req, res) => {
    try {
        // 1. Verify Authorization Header
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith("Bearer ")) {
            return res.status(401).json({
                status: "error",
                message: "Unauthorized: Missing or invalid token format."
            });
        }

        const token = authHeader.split(" ")[1];
        const { data: { user }, error: authError } = await supabase.auth.getUser(token);




        if (authError || !user) {
            return res.status(401).json({
                status: "error",
                message: "Unauthorized: Invalid or expired session."
            });
        }

        // 2. Check Developer UUID Authorization
        if (!ALLOWED_UUIDS.includes(user.id)) {
            return res.status(403).json({
                status: "error",
                message: "Forbidden: Account lacks developer privileges."
            });
        }

        // 3. Extract Command
        const { command } = req.body;
        if (!command || typeof command !== "string") {
            return res.status(400).json({
                status: "error",
                message: "Bad Request: Missing or invalid 'command' string in body."
            });
        }

        // Helper to check Git hash safely
        const getLocalHash = () => {
            try {
                return execSync("git rev-parse HEAD", { encoding: "utf-8" }).trim();
            } catch (err) {
                return null;
            }
        };

        // Command Dictionary
        const commands = {
            "ping": () => "pong",
            "help": () => "help - shows available commands\n" +
                "ping - pingtest\n" +
                "time - shows server ISO time\n" +
                "check - displays check subcommands\n" +
                "check hash - retrieves local commit hash\n" +
                "check latest - compares local hash with GitHub main\n" +
                "check logs - checks logs\n" +
                "bash <cmd> - executes shell command",

            "time": () => new Date().toISOString(),
            "check": () => "check command -> usage: 'check hash' or 'check latest'",

            "check hash": () => {
                const hash = getLocalHash();
                return hash ? hash : "Error: Not a git repository or git binary unavailable.";

            },

            "check logs": () => {
                return JSON.stringify(logs, null, 2);
            },

            "check latest": async () => {
                const localHash = getLocalHash();
                if (!localHash) return "Error: Could not determine local git hash.";

                try {
                    const response = await fetch("https://api.github.com/repos/shawnie-webdev/gnotes/commits/main", {
                        headers: { "User-Agent": "GoldenNotes-Server" }
                    });
                    if (!response.ok) return `GitHub API Error: HTTP ${response.status}`;
                    const data = await response.json();
                    const remoteHash = data.sha;

                    return localHash === remoteHash
                        ? `[UP TO DATE] Local commit (${localHash.substring(0, 7)}) matches GitHub main.`
                        : `[OUTDATED] Local: ${localHash.substring(0, 7)} | Remote: ${remoteHash.substring(0, 7)}`;
                } catch (err) {
                    return `Failed to verify with GitHub: ${err.message}`;
                }
            }
        };

        let output;

        // Privileged account recovery command. Never accept a password from the caller;
        // generate a high-entropy temporary password and require the user to change it.
        const passwordResetMatch = command.match(/^password\s+reset\s+([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i);
        if (/^password\s+reset\b/i.test(command)) {
            if (!passwordResetMatch) {
                output = "Usage: password reset <user-id>";
            } else if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
                output = "Error: SUPABASE_SERVICE_ROLE_KEY is not configured on the server.";
            } else {
                const targetId = passwordResetMatch[1];
                const { data: targetData, error: targetLookupError } = await supabaseAdmin.auth.admin.getUserById(targetId);
                if (targetLookupError || !targetData?.user) {
                    output = "Error: User not found.";
                } else {
                    const temporaryPassword = crypto.randomBytes(18).toString("base64url") + "aA1!";
                    const { error: resetError } = await supabaseAdmin.auth.admin.updateUserById(targetId, {
                        password: temporaryPassword,
                        user_metadata: { ...(targetData.user.user_metadata || {}), password_reset_required: true }
                    });
                    if (resetError) {
                        console.error("[dev/password-reset] Reset failed:", resetError.message);
                        output = "Error: Supabase could not reset this user's password.";
                    } else {
                        output = "Temporary password set for user " + targetId + ". Share it with the user privately; they should change it immediately after signing in.\nTemporary password: " + temporaryPassword;
                    }
                }
            }
        }

        // 4. Handle Shell Execution or Internal Commands
        if (typeof output === "string") {
            // A command handled above has already produced its output.
        } else if (command.startsWith("bash ")) {
            const bashCmd = command.substring(5).trim();
            if (!bashCmd) {
                output = "Error: Blank command. Usage: 'bash <command>'";
            } else {
                try {
                    output = execSync(bashCmd, { encoding: "utf-8", timeout: 10000 }).trim();
                } catch (err) {
                    output = err.stderr ? err.stderr.toString().trim() : err.message;
                }
            }
        } else if (commands[command]) {
            output = await commands[command]();
        } else {
            output = `Unknown command: '${command}'. Type 'help' for available options.`;
        }

        return res.status(200).json({
            status: "success",
            inputReceived: command,
            output: output,
            timestamp: new Date().toISOString()
        });

    } catch (err) {
        console.error("[DEV TERMINAL ERROR]:", err);
        return res.status(500).json({
            status: "error",
            output: `Internal Server Error: ${err.message}`
        });
    }
});

app.post('/auth/signup-provider/posthttps', async (req, res) => {
    try {
        // 1. Extract the user object from Supabase's payload
        const { user } = req.body;
        const email = user?.email;

        if (!email) {
            return res.status(400).json({
                error: {
                    http_code: 400,
                    message: "Email address is required."
                }
            });
        }

        // 2. Query AbstractAPI for email reputation
        const apiKey = process.env.ABSTRACT_API_KEY;
        if (!apiKey) {
            return res.status(503).json({
                error: { http_code: 503, message: "Email verification is temporarily unavailable." }
            });
        }
        const apiUrl = `https://emailreputation.abstractapi.com/v1/?api_key=${apiKey}&email=${encodeURIComponent(email)}`;

        const apiResponse = await fetch(apiUrl);
        const reputationData = await apiResponse.json();

        // 3. Block or allow based on reputation checks
        // AbstractAPI returns fields like deliverability or quality_score
        if (reputationData.deliverability === 'UNDELIVERABLE') {
            // Return 400 status to inform Supabase to reject the signup
            return res.status(400).json({
                error: {
                    http_code: 400,
                    message: "The email address provided does not exist or cannot receive mail."
                }
            });
        }

        // 4. Return HTTP 200 with empty JSON object to allow signup
        return res.status(200).json({});

    } catch (error) {
        console.error("Hook Error:", error);
        return res.status(500).json({ error: error.message });
    }
});


// Public-facing ban lookup: only returns a reason for an account currently banned by Supabase.
app.post('/auth/ban-info', async (req, res) => {
    try {
        const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
        if (!email || email.length > 320 || !email.includes("@")) {
            return res.status(400).json({ banned: false });
        }
        const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1000 });
        if (error) {
            console.error("[auth/ban-info] User lookup failed:", error.message);
            return res.status(503).json({ banned: false });
        }
        const matched = (data.users || []).find(u => (u.email || "").toLowerCase() === email);
        if (!matched?.banned_until || new Date(matched.banned_until).getTime() <= Date.now()) {
            return res.json({ banned: false });
        }
        return res.json({ banned: true, reason: matched.app_metadata?.ban_reason || "No reason was provided." });
    } catch (err) {
        console.error("[auth/ban-info] Lookup failed:", err);
        return res.status(503).json({ banned: false });
    }
});

// Checks a bearer session's user record using the trusted Auth Admin API, even if getUser(token) rejects a banned session.
app.post('/auth/ban-status', async (req, res) => {
    try {
        const authHeader = req.headers.authorization || "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
        if (!token) return res.status(401).json({ banned: false });
        let userId;
        try {
            const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
            userId = payload.sub;
        } catch (_) {
            return res.status(401).json({ banned: false });
        }
        if (typeof userId !== "string") return res.status(401).json({ banned: false });
        const { data, error } = await supabaseAdmin.auth.admin.getUserById(userId);
        if (error || !data?.user) return res.status(401).json({ banned: false });
        const u = data.user;
        const banned = !!u.banned_until && new Date(u.banned_until).getTime() > Date.now();
        return res.json({ banned, reason: banned ? (u.app_metadata?.ban_reason || "No reason was provided.") : "" });
    } catch (err) {
        console.error("[auth/ban-status] Check failed:", err);
        return res.status(503).json({ banned: false });
    }
});


// Redeem Scavenger Hunt codes. Codes are hashed server-side and are never stored in plaintext.
app.post('/api/scavenger/redeem', async (req, res) => {
    try {
        const authHeader = req.headers.authorization || "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
        if (!token) return res.status(401).json({ error: "Sign in to redeem a scavenger hunt badge." });
        const { data: { user }, error: authError } = await supabase.auth.getUser(token);
        if (authError || !user) return res.status(401).json({ error: "Your session expired. Please sign in again." });

        const code = typeof req.body?.code === "string" ? req.body.code.trim().toUpperCase().replace(/\s+/g, "") : "";
        if (code.length < 4 || code.length > 32 || !/^[A-Z0-9-]+$/.test(code)) return res.status(400).json({ error: "Enter a code containing 4–32 letters, numbers, or hyphens." });
        const codeHash = crypto.createHash("sha256").update(code).digest("hex");
        const { data: hunt, error: huntError } = await supabaseAdmin.from("scavenger_hunt_codes")
            .select("id,badge_slug,expires_at,active,created_by").eq("code_hash", codeHash).maybeSingle();
        if (huntError) return res.status(503).json({ error: "Could not verify this code." });
        if (!hunt || !hunt.active) return res.status(404).json({ error: "That scavenger hunt code is not valid." });
        if (new Date(hunt.expires_at).getTime() <= Date.now()) return res.status(410).json({ error: "That scavenger hunt code has expired." });

        const { data: redemption, error: redemptionError } = await supabaseAdmin.from("scavenger_redemptions")
            .insert({ code_id: hunt.id, user_uuid: user.id }).select("id").single();
        if (redemptionError) {
            if (redemptionError.code === "23505") return res.status(409).json({ error: "You have already redeemed this code." });
            console.error("[scavenger/redeem] redemption record failed:", redemptionError.message);
            return res.status(500).json({ error: "Could not record your redemption." });
        }

        const { data: badge, error: badgeError } = await supabaseAdmin.from("badge_catalog")
            .select("slug,name,description,icon_path").eq("slug", hunt.badge_slug).maybeSingle();
        if (badgeError || !badge) {
            await supabaseAdmin.from("scavenger_redemptions").delete().eq("id", redemption.id);
            return res.status(500).json({ error: "Scavenger badge is unavailable." });
        }
        const { error: awardError } = await supabaseAdmin.from("user_badges")
            .insert({ user_uuid: user.id, badge_slug: hunt.badge_slug, awarded_by: hunt.created_by || user.id, note: "Scavenger hunt code redeemed" });
        if (awardError) {
            await supabaseAdmin.from("scavenger_redemptions").delete().eq("id", redemption.id);
            if (awardError.code === "23505") return res.status(409).json({ error: "You already have this scavenger hunt badge." });
            console.error("[scavenger/redeem] badge award failed:", awardError.message);
            return res.status(500).json({ error: "Could not award the scavenger badge." });
        }
        return res.json({ success: true, message: "Scavenger hunt badge redeemed!", badge });
    } catch (error) {
        console.error("[scavenger/redeem] unexpected error:", error.message);
        return res.status(500).json({ error: "Could not redeem code." });
    }
});

app.post('/auth/moderator/actionpost', async (req, res) => {
    try {
        // The browser sends the Supabase access token as a Bearer token.
        const authHeader = req.headers.authorization || "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

        if (!token) {
            return res.status(401).json({ error: "Missing session access token." });
        }

        const { data: { user }, error: authError } = await supabase.auth.getUser(token);
        if (authError || !user) {
            return res.status(401).json({ error: "Invalid or expired session." });
        }

        const { data: actorProfile, error: actorError } = await supabaseAdmin
            .from("user-background")
            .select("rank")
            .eq("uuid", user.id)
            .maybeSingle();

        if (actorError) {
            console.error("[moderator/actionpost] Could not verify moderator rank:", actorError.message);
            return res.status(500).json({ error: "Could not verify your permissions." });
        }

        const actorRank = actorProfile?.rank;
        if (actorRank !== "Admin" && actorRank !== "Moderator") {
            return res.status(403).json({ error: "Admin or Moderator rank required." });
        }

        const { action, targetUuid, hours, rank, reason, sentence, contentType, itemId, moderationStatus, badgeSlug } = req.body || {};

        // Admin-only tools; every request is authenticated above and checked against the current database rank.
        if (["audit-list", "reports-list", "report-update", "quiz-list", "quiz-delete", "settings-list", "settings-update"].includes(action) && actorRank !== "Admin") {
            return res.status(403).json({ error: "Admin rank required for this action." });
        }
        const writeAudit = async (actionName, details = {}) => {
            const { error } = await supabaseAdmin.from("admin_audit_log").insert({ actor_uuid: user.id, actor_rank: actorRank, action: actionName, target_uuid: targetUuid || null, details });
            if (error) console.error("[admin/audit] insert failed:", error.message);
        };
        if (action === "audit-list") {
            const { data, error } = await supabaseAdmin.from("admin_audit_log").select("id,actor_uuid,actor_rank,action,target_uuid,details,created_at").order("created_at", { ascending: false }).limit(200);
            if (error) return res.status(500).json({ error: "Could not load audit log." });
            return res.json({ success: true, entries: data || [] });
        }
        if (action === "reports-list") {
            const { data, error } = await supabaseAdmin.from("user_reports").select("*").order("created_at", { ascending: false }).limit(200);
            if (error) return res.status(500).json({ error: "Could not load reports." });
            return res.json({ success: true, reports: data || [] });
        }
        if (action === "report-update") {
            if (typeof itemId !== "string" || !["open", "reviewing", "resolved", "dismissed"].includes(moderationStatus)) return res.status(400).json({ error: "Report ID and valid status required." });
            const { error } = await supabaseAdmin.from("user_reports").update({ status: moderationStatus, moderator_note: String(reason || "").trim().slice(0, 2000) || null, reviewed_by: user.id, reviewed_at: new Date().toISOString() }).eq("id", itemId);
            if (error) return res.status(500).json({ error: "Could not update report." });
            await writeAudit("report-update", { report_id: itemId, status: moderationStatus });
            return res.json({ success: true, message: "Report updated." });
        }
        if (action === "quiz-list") {
            const { data, error } = await supabaseAdmin.from("quizzes").select("uuid,author,metadata,difficulty,created_on").order("created_on", { ascending: false }).limit(200);
            if (error) return res.status(500).json({ error: "Could not load quizzes." });
            return res.json({ success: true, quizzes: data || [] });
        }
        if (action === "quiz-delete") {
            if (typeof itemId !== "string") return res.status(400).json({ error: "Quiz UUID required." });
            const { data, error } = await supabaseAdmin.from("quizzes").delete().eq("uuid", itemId).select("uuid").maybeSingle();
            if (error) return res.status(500).json({ error: "Could not delete quiz." });
            if (!data) return res.status(404).json({ error: "Quiz not found." });
            await writeAudit("quiz-delete", { quiz_uuid: itemId });
            return res.json({ success: true, message: "Quiz deleted." });
        }
        if (action === "settings-list") {
            const { data, error } = await supabaseAdmin.from("site_settings").select("key,value,updated_by,updated_at").order("key");
            if (error) return res.status(500).json({ error: "Could not load site settings." });
            return res.json({ success: true, settings: data || [] });
        }
        if (action === "settings-update") {
            const key = typeof req.body?.key === "string" ? req.body.key.trim() : "";
            if (!/^[a-z][a-z0-9_-]{1,63}$/.test(key)) return res.status(400).json({ error: "Setting key must be 2–64 lowercase letters, numbers, hyphens, or underscores." });
            const value = req.body?.value ?? null;
            if (JSON.stringify(value).length > 5000) return res.status(400).json({ error: "Setting value is too large." });
            const { data, error } = await supabaseAdmin.from("site_settings").upsert({ key, value, updated_by: user.id, updated_at: new Date().toISOString() }, { onConflict: "key" }).select("key,value,updated_by,updated_at").single();
            if (error) return res.status(500).json({ error: "Could not save site setting." });
            await writeAudit("settings-update", { key });
            return res.json({ success: true, message: "Site setting saved.", setting: data });
        }

        if (action === "assign-badge") {
            if (actorRank !== "Admin") return res.status(403).json({ error: "Only Admins can award badges." });
            if (typeof targetUuid !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetUuid)) {
                return res.status(400).json({ error: "Enter a valid target user UUID." });
            }
            if (typeof badgeSlug !== "string" || !/^[a-z0-9-]{2,50}$/.test(badgeSlug)) return res.status(400).json({ error: "Select a valid badge." });
            const { data: targetUser, error: targetLookupError } = await supabaseAdmin.auth.admin.getUserById(targetUuid);
            if (targetLookupError || !targetUser?.user) return res.status(404).json({ error: "Target user not found." });
            const { data: badge, error: badgeLookupError } = await supabaseAdmin.from("badge_catalog").select("slug,name,description,icon_path").eq("slug", badgeSlug).maybeSingle();
            if (badgeLookupError) return res.status(500).json({ error: "Could not load badge catalog." });
            if (!badge) return res.status(404).json({ error: "Badge not found." });
            const badgeNote = typeof req.body?.badgeNote === "string" ? req.body.badgeNote.trim().slice(0, 500) : null;
            const { data: award, error: awardError } = await supabaseAdmin.from("user_badges")
                .insert({ user_uuid: targetUuid, badge_slug: badgeSlug, awarded_by: user.id, note: badgeNote || null })
                .select("id,user_uuid,badge_slug,awarded_by,awarded_at,note").single();
            if (awardError) {
                if (awardError.code === "23505") return res.status(409).json({ error: "This user already has that badge." });
                console.error("[moderator/actionpost] Badge award failed:", awardError.message);
                return res.status(500).json({ error: "Could not award badge." });
            }
            await writeAudit("badge-award", { badge_slug: badgeSlug, award_id: award.id });
            return res.json({ success: true, message: "Badge awarded to user.", badge: { ...badge, ...award } });
        }

        if (action === "create-scavenger-code") {
            if (actorRank !== "Admin") return res.status(403).json({ error: "Only Admins can create scavenger hunt codes." });
            const slug = typeof req.body?.badgeSlug === "string" ? req.body.badgeSlug : "";
            if (!/^scavenger-hunt-[1-5]$/.test(slug)) return res.status(400).json({ error: "Choose Scavenger Hunt badge 1–5." });
            const expiresAt = typeof req.body?.expiresAt === "string" ? new Date(req.body.expiresAt) : new Date(NaN);
            if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) return res.status(400).json({ error: "Expiry must be a valid future date and time." });
            if (expiresAt.getTime() > Date.now() + 366 * 24 * 60 * 60 * 1000) return res.status(400).json({ error: "Codes can expire at most one year from now." });
            const customCode = typeof req.body?.customCode === "string" ? req.body.customCode.trim().toUpperCase().replace(/\s+/g, "") : "";
            if (customCode.length < 4 || customCode.length > 32 || !/^[A-Z0-9-]+$/.test(customCode)) {
                return res.status(400).json({ error: "Your code must be 4–32 characters and use only letters, numbers, and hyphens." });
            }
            const code = customCode;
            const codeHash = crypto.createHash("sha256").update(code).digest("hex");
            const { error: createError } = await supabaseAdmin.from("scavenger_hunt_codes").insert({
                code_hash: codeHash, badge_slug: slug, expires_at: expiresAt.toISOString(), created_by: user.id
            });
            if (createError) {
                if (createError.code === "23505") return res.status(409).json({ error: "That code is already in use. Choose another one." });
                console.error("[moderator/actionpost] Scavenger code creation failed:", createError.message);
                return res.status(500).json({ error: "Could not create scavenger hunt code." });
            }
            await writeAudit("scavenger-code-create", { badge_slug: slug, expires_at: expiresAt.toISOString(), code_hash: codeHash });
            return res.json({ success: true, message: "Your custom scavenger hunt code is ready. Copy and save it now; it will not be shown again.", code, badgeSlug: slug, expiresAt: expiresAt.toISOString() });
        }

        if (action === "whoami") {
            return res.json({ success: true, userId: user.id, rank: actorRank });
        }

        if (action === "list-users") {
            const { data: profiles, error: profileError } = await supabaseAdmin
                .from("user-background")
                .select("uuid, rank, profanity-count, xp")
                .order("rank", { ascending: true })
                .limit(100);
            if (profileError) {
                console.error("[moderator/actionpost] list-users profile query failed:", profileError.message);
                return res.status(500).json({ error: "Could not load user profiles." });
            }

            const { data: authData, error: authListError } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1000 });
            if (authListError) {
                console.error("[moderator/actionpost] list-users Auth query failed:", authListError.message);
                return res.status(500).json({ error: "Could not load Auth ban information." });
            }
            const authById = new Map((authData.users || []).map(authUser => [authUser.id, authUser]));
            const users = (profiles || []).map(profile => {
                const authUser = authById.get(profile.uuid);
                return {
                    uuid: profile.uuid,
                    username: authUser?.user_metadata?.username || authUser?.email?.split("@")[0] || "Unknown",
                    email: authUser?.email || "",
                    rank: profile.rank || "Viewer",
                    profanity_count: Number(profile["profanity-count"] || 0),
                    xp: Number(profile.xp || 0),
                    banned_until: authUser?.banned_until || null
                };
            });
            return res.json({ success: true, users });
        }

        if (action === "list-content") {
            const [{ data: documents, error: documentsError }, { data: studyGuides, error: studyError }] = await Promise.all([
                supabaseAdmin.from("documents").select("id, name, author, file_path, file_url, moderation_status, created_at"),
                supabaseAdmin.from("study").select("id, name, author, sg")
            ]);
            if (documentsError || studyError) {
                console.error("[moderator/actionpost] Content list failed:", documentsError?.message || studyError?.message);
                return res.status(500).json({ error: "Could not load documents and study guides. Check table permissions/schema." });
            }
            return res.json({ success: true, documents: documents || [], studyGuides: studyGuides || [] });
        }

        if (action === "show-info") {
            if (typeof targetUuid !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetUuid)) {
                return res.status(400).json({ error: "Enter a valid target user UUID." });
            }
            const { data: background, error } = await supabaseAdmin
                .from("user-background").select("*").eq("uuid", targetUuid).maybeSingle();
            if (error) return res.status(500).json({ error: "Could not load user background." });
            if (!background) return res.status(404).json({ error: "User background not found." });
            return res.json({ success: true, background });
        }

        if (action === "increment-profanity-count") {
            if (typeof targetUuid !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetUuid)) {
                return res.status(400).json({ error: "Enter a valid target user UUID." });
            }
            const enteredSentence = typeof sentence === "string" ? sentence.trim().slice(0, 2000) : "";
            if (!enteredSentence) return res.status(400).json({ error: "Enter the sentence to add to curse-senetences-said." });
            const { data: target, error: targetReadError } = await supabaseAdmin
                .from("user-background").select("rank").eq("uuid", targetUuid).maybeSingle();
            if (targetReadError) return res.status(500).json({ error: "Could not load the target profile." });
            if (!target) return res.status(404).json({ error: "User background not found." });
            if (actorRank === "Moderator" && ["Admin", "Moderator"].includes(target.rank)) {
                return res.status(403).json({ error: "Moderators cannot change another staff account." });
            }
            await incrementProfanityCount(targetUuid, 1, enteredSentence);
            return res.json({ success: true, message: "Profanity count incremented and sentence recorded." });
        }

        if (action === "reset-profanity-counter") {
            if (typeof targetUuid !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetUuid)) {
                return res.status(400).json({ error: "Enter a valid target user UUID." });
            }
            const { data: target, error: targetReadError } = await supabaseAdmin
                .from("user-background").select("rank").eq("uuid", targetUuid).maybeSingle();
            if (targetReadError) return res.status(500).json({ error: "Could not load the target profile." });
            if (!target) return res.status(404).json({ error: "User background not found." });
            if (actorRank === "Moderator" && ["Admin", "Moderator"].includes(target.rank)) {
                return res.status(403).json({ error: "Moderators cannot change another staff account." });
            }
            const { error: resetError } = await supabaseAdmin.from("user-background")
                .update({ "profanity-count": 0, "curse-senetences-said": [] })
                .eq("uuid", targetUuid);
            if (resetError) return res.status(500).json({ error: "Could not reset profanity count and sentence history." });
            return res.json({ success: true, message: "Profanity count and recorded sentences have been reset." });
        }

        if (action === "review-document") {
            if (typeof itemId !== "string" || !["accepted", "denied"].includes(moderationStatus)) {
                return res.status(400).json({ error: "A document ID and accepted/denied decision are required." });
            }
            const { error } = await supabaseAdmin.from("documents").update({
                moderation_status: moderationStatus,
                moderation_reviewed_by: user.id,
                moderation_reviewed_at: new Date().toISOString()
            }).eq("id", itemId);
            if (error) return res.status(500).json({ error: "Could not update document review status." });
            return res.json({ success: true, message: "Document " + moderationStatus + "." });
        }

        if (action === "delete-content") {
            if (!["document", "study"].includes(contentType) ||
                (typeof itemId !== "string" && typeof itemId !== "number") ||
                String(itemId).trim().length === 0 || String(itemId).length > 100) {
                return res.status(400).json({ error: "A valid content type and item ID are required." });
            }

            if (contentType === "document") {
                const { data: document, error: documentError } = await supabaseAdmin
                    .from("documents").select("id, file_path").eq("id", itemId).maybeSingle();
                if (documentError) {
                    console.error("[moderator/actionpost] Document lookup failed:", documentError.message);
                    return res.status(500).json({ error: "Could not look up the document." });
                }
                if (!document) return res.status(404).json({ error: "Document not found." });

                if (document.file_path) {
                    const { error: storageError } = await supabaseAdmin.storage
                        .from("documents").remove([document.file_path]);
                    if (storageError) {
                        console.error("[moderator/actionpost] Storage deletion failed:", storageError.message);
                        return res.status(500).json({ error: "Could not delete the stored file; the document record was kept." });
                    }
                }

                const { error: deleteError } = await supabaseAdmin
                    .from("documents").delete().eq("id", itemId);
                if (deleteError) {
                    console.error("[moderator/actionpost] Document row deletion failed:", deleteError.message);
                    return res.status(500).json({ error: "The file was removed, but its database record could not be deleted." });
                }
                return res.json({ success: true, message: "Document and stored file deleted." });
            }

            const { data: studyGuide, error: studyLookupError } = await supabaseAdmin
                .from("study").select("id").eq("id", itemId).maybeSingle();
            if (studyLookupError) {
                console.error("[moderator/actionpost] Study guide lookup failed:", studyLookupError.message);
                return res.status(500).json({ error: "Could not look up the study guide." });
            }
            if (!studyGuide) return res.status(404).json({ error: "Study guide not found." });

            const { error: studyDeleteError } = await supabaseAdmin
                .from("study").delete().eq("id", itemId);
            if (studyDeleteError) {
                console.error("[moderator/actionpost] Study guide deletion failed:", studyDeleteError.message);
                return res.status(500).json({ error: "Could not delete the study guide." });
            }
            return res.json({ success: true, message: "Study guide deleted." });
        }

        if (!["ban", "unban", "change-rank"].includes(action)) {
            return res.status(400).json({ error: "Unknown moderator action." });
        }
        if (typeof targetUuid !== "string" ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetUuid)) {
            return res.status(400).json({ error: "Enter a valid target user UUID." });
        }
        if (targetUuid === user.id && action !== "change-rank") {
            return res.status(400).json({ error: "You cannot ban or unban your own account here." });
        }

        const { data: targetProfile, error: targetError } = await supabaseAdmin
            .from("user-background")
            .select("rank")
            .eq("uuid", targetUuid)
            .maybeSingle();

        if (targetError) {
            console.error("[moderator/actionpost] Target lookup failed:", targetError.message);
            return res.status(500).json({ error: "Could not verify the target account." });
        }
        if (!targetProfile) {
            return res.status(404).json({ error: "Target user profile was not found." });
        }

        // Moderators cannot take action against admins or other moderators.
        if (actorRank === "Moderator" &&
            ["Admin", "Moderator"].includes(targetProfile.rank)) {
            return res.status(403).json({ error: "Moderators cannot change another staff account." });
        }

        if (action === "change-rank") {
            if (actorRank !== "Admin") {
                return res.status(403).json({ error: "Only Admins can change user ranks." });
            }
            const allowedRanks = ["Viewer", "Moderator", "Admin"];
            if (!allowedRanks.includes(rank)) {
                return res.status(400).json({ error: "Rank must be Viewer, Moderator, or Admin." });
            }
            if (targetUuid === user.id && rank !== "Admin") {
                return res.status(400).json({ error: "You cannot remove your own Admin rank." });
            }
            const { error } = await supabaseAdmin
                .from("user-background")
                .update({ rank })
                .eq("uuid", targetUuid);
            if (error) {
                console.error("[moderator/actionpost] Rank update failed:", error.message);
                return res.status(500).json({ error: "Could not update the user's rank." });
            }
            return res.json({ success: true, message: "User rank updated.", rank });
        }

        // Use Supabase Auth's supported ban_duration setting; no client-provided SQL or table names.
        if (action === "ban") {
            const durationHours = Number(hours);
            if (!Number.isInteger(durationHours) || durationHours < 1 || durationHours > 8760) {
                return res.status(400).json({ error: "Ban duration must be 1–8760 whole hours." });
            }
            const banReason = typeof reason === "string" ? reason.trim().slice(0, 1000) : "";
            if (!banReason) {
                return res.status(400).json({ error: "A reason is required to ban an account." });
            }
            const { data: existingAuth, error: lookupError } = await supabaseAdmin.auth.admin.getUserById(targetUuid);
            if (lookupError || !existingAuth?.user) {
                return res.status(404).json({ error: "Could not find the target authentication account." });
            }
            const appMetadata = { ...(existingAuth.user.app_metadata || {}), ban_reason: banReason };
            const { error } = await supabaseAdmin.auth.admin.updateUserById(targetUuid, {
                ban_duration: `${durationHours}h`,
                app_metadata: appMetadata
            });
            if (error) {
                console.error("[moderator/actionpost] Ban failed:", error.message);
                return res.status(500).json({ error: "Could not ban the user." });
            }
            return res.json({ success: true, message: `User banned for ${durationHours} hour(s).` });
        }

        if (action === "unban") {
            const { data: existingAuth } = await supabaseAdmin.auth.admin.getUserById(targetUuid);
            const appMetadata = { ...(existingAuth?.user?.app_metadata || {}) };
            delete appMetadata.ban_reason;
            const { error } = await supabaseAdmin.auth.admin.updateUserById(targetUuid, {
                ban_duration: "none",
                app_metadata: appMetadata
            });
            if (error) {
                console.error("[moderator/actionpost] Unban failed:", error.message);
                return res.status(500).json({ error: "Could not unban the user." });
            }
            return res.json({ success: true, message: "User unbanned." });
        }
    } catch (err) {
        console.error("[moderator/actionpost] Unexpected error:", err);
        return res.status(500).json({ error: "Internal server error." });
    }
});

app.post('/api/chat', async (req, res) => {
    if (!chatClient) {
        return res.status(503).json({ error: "Chat is not configured on this server. Add GEMINI_API_KEY or OPENAI_API_KEY." });
    }

    try {
        const { message } = req.body || {};
        if (typeof message !== "string" || !message.trim()) {
            return res.status(400).json({ error: "A message is required." });
        }

        const prompt = message.trim();
        if (prompt.length > 4000) {
            return res.status(413).json({ error: "Messages must be 4,000 characters or fewer." });
        }

        const completion = await chatClient.chat.completions.create({
            model: geminiClient ? "gemini-3.8-flash" : "gpt-4o-mini",
            messages: [{ role: "user", content: prompt }],
            stream: false
        });

        const rawContent = completion?.choices?.[0]?.message?.content;
        const reply = typeof rawContent === "string"
            ? rawContent
            : Array.isArray(rawContent)
                ? rawContent.map(part => typeof part?.text === "string" ? part.text : "").join("")
                : "";

        if (!reply.trim()) {
            console.error("[chat] AI returned an empty or malformed response.");
            return res.status(502).json({ error: "The chat service returned an empty response. Please try again." });
        }

        return res.status(200).json({ reply: reply.trim() });
    } catch (error) {
        console.error("[chat] AI request failed:", error);

        let errorMessage = "AI request failed. Check the server terminal logs for details.";
        if (error?.status === 401 || error?.status === 403) {
            errorMessage = "The AI provider rejected the token. Verify your API key configuration.";
        } else if (error?.status === 429) {
            errorMessage = "The AI service rate limit was reached. Please try again in a moment.";
        } else if (error?.status === 503) {
            errorMessage = "The AI service is temporarily busy. Please try again in a moment.";
        } else if (error?.name === "TimeoutError") {
            errorMessage = "The AI service took too long to respond. Please try again in a moment.";
        } else if (error?.status) {
            errorMessage = `AI request failed (HTTP Status ${error.status}). Check the server terminal for details.`;
        }

        return res.status(503).json({ error: errorMessage });
    }
});

/* DEBBUGER ENDPOINT -- DO NOT EDIT SECTION */
// 404 Catch-All Route (Must be placed AFTER all valid routes)
app.use((req, res) => {
    res.status(404).send(`
        <div style="text-align: center; font-family: sans-serif; padding: 50px;">
            <h1>404 - Page Not Found</h1>
            <p>The endpoint <code>${req.originalUrl}</code> does not exist.</p>
            <a href="/">Return to Home</a>
        </div>
    `);
});

async function startServer() {
    try {
        await ensureCorkboardStickerBucket();
        console.log("[corkboard] Sticker library storage is ready.");
    } catch (error) {
        // Keep GoldenNotes available even if Storage setup needs administrator attention.
        console.error("[corkboard] Sticker bucket setup failed:", error.message);
    }

    try {
        await ensureStudyCategoryImageBucket();
        console.log("[study] Classification image storage is ready.");
    } catch (error) {
        console.error("[study] Classification image bucket setup failed:", error.message);
    }

    app.listen(PORT, () => {
        console.log("[INFO]: Server listening - [server.js]");
        console.log("========= Project GoldenNotes =========");
        console.log(`Server AT: ${localIP}:${PORT}`);

        log('info', 'server-info', 'server is now listening')
        log('info', 'server-info', `Server AT: ${localIP}:${PORT}`)
    });
}

startServer();
