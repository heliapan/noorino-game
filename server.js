
const path = require("path");
require("dotenv").config();

const express = require("express");
const { createClient } = require("@supabase/supabase-js");

const app = express();
app.use(express.json({ limit: "32kb" }));

app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");

  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

const requiredEnv = [
  "SUPABASE_URL",
  "SUPABASE_SECRET_KEY",
  "SUPABASE_PUBLISHABLE_KEY"
];

for (const key of requiredEnv) {
  if (!process.env[key]) {
    console.error(`Missing environment variable: ${key}`);
    process.exit(1);
  }
}

const supabaseAdmin = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SECRET_KEY,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    },
    global: {
      headers: {
        Authorization: `Bearer ${process.env.SUPABASE_SECRET_KEY}`
      }
    }
  }
);

const supabasePublic = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_PUBLISHABLE_KEY
);

const SUBJECTS = ["religion", "math", "literature", "arabic"];

const EMPTY_SUBJECT_XP = {
  religion: 0,
  math: 0,
  literature: 0,
  arabic: 0
};

function makeEmail(username) {
  return `${username.toLowerCase()}@noorino.invalid`;
}

function normalizeUsername(username) {
  return String(username || "").trim().toLowerCase();
}

function getBearerToken(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return null;
  return header.slice(7).trim();
}

async function getAuthenticatedUser(req) {
  const token = getBearerToken(req);

  if (!token) return null;

  const { data, error } = await supabasePublic.auth.getUser(token);

  if (error || !data.user) return null;

  return data.user;
}

function normalizeSubjectXP(value) {
  const result = { ...EMPTY_SUBJECT_XP };

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return result;
  }

  for (const subject of SUBJECTS) {
    const amount = Number(value[subject]);

    result[subject] =
      Number.isSafeInteger(amount) && amount >= 0
        ? amount
        : 0;
  }

  return result;
}

// ثبت‌نام
app.post("/api/register", async (req, res) => {
  let createdUserId = null;

  try {
    const username = normalizeUsername(req.body.username);
    const password = String(req.body.password || "");
    const displayName = String(req.body.displayName || username).trim();

    if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
      return res.status(400).json({
        error: "نام کاربری باید ۳ تا ۲۰ کاراکتر انگلیسی، عدد یا _ باشد."
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        error: "رمز عبور باید حداقل ۸ کاراکتر باشد."
      });
    }

    if (displayName.length > 20) {
      return res.status(400).json({
        error: "نام نمایشی حداکثر باید ۲۰ کاراکتر باشد."
      });
    }

    const { data: existing, error: checkError } = await supabaseAdmin
      .from("profiles")
      .select("id")
      .eq("username", username)
      .maybeSingle();

    if (checkError) throw checkError;

    if (existing) {
      return res.status(409).json({
        error: "این نام کاربری قبلاً ثبت شده است."
      });
    }

    const { data: authData, error: authError } =
      await supabaseAdmin.auth.admin.createUser({
        email: makeEmail(username),
        password,
        email_confirm: true
      });

    if (authError) {
      if (authError.message?.toLowerCase().includes("already")) {
        return res.status(409).json({
          error: "این نام کاربری قبلاً ثبت شده است."
        });
      }

      throw authError;
    }

    createdUserId = authData.user.id;

    const { error: profileError } = await supabaseAdmin
      .from("profiles")
      .insert({
        id: createdUserId,
        username,
        display_name: displayName,
        total_xp: 0,
        subject_xp: EMPTY_SUBJECT_XP
      });

    if (profileError) throw profileError;

    return res.status(201).json({
      message: "حساب با موفقیت ساخته شد."
    });

  } catch (error) {
    console.error("Register error:", error);

    if (createdUserId) {
      await supabaseAdmin.auth.admin.deleteUser(createdUserId);
    }

    if (error.code === "23505") {
      return res.status(409).json({
        error: "این نام کاربری قبلاً ثبت شده است."
      });
    }

    return res.status(500).json({
      error: "ثبت‌نام انجام نشد. دوباره تلاش کن."
    });
  }
});

// ورود
app.post("/api/login", async (req, res) => {
  try {
    const username = normalizeUsername(req.body.username);
    const password = String(req.body.password || "");

    if (!username || !password) {
      return res.status(400).json({
        error: "نام کاربری و رمز عبور را وارد کن."
      });
    }

    const { data, error } =
      await supabasePublic.auth.signInWithPassword({
        email: makeEmail(username),
        password
      });

    if (error || !data.session) {
      return res.status(401).json({
        error: "نام کاربری یا رمز عبور اشتباه است."
      });
    }

    return res.json({
      message: "ورود موفقیت‌آمیز بود.",
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
      user: {
        id: data.user.id,
        username
      }
    });

  } catch (error) {
    console.error("Login error:", error);

    return res.status(500).json({
      error: "ورود انجام نشد. دوباره تلاش کن."
    });
  }
});

// دریافت امتیازهای ذخیره‌شده بازیکن
app.get("/api/progress", async (req, res) => {
  try {
    const user = await getAuthenticatedUser(req);

    if (!user) {
      return res.status(401).json({
        error: "نشست کاربری معتبر نیست. دوباره وارد شو."
      });
    }

    const { data, error } = await supabaseAdmin
      .from("profiles")
      .select("username, display_name, total_xp, subject_xp")
      .eq("id", user.id)
      .single();

    if (error) throw error;

    return res.json({
      username: data.username,
      displayName: data.display_name,
      totalXP: Number(data.total_xp) || 0,
      subjectXP: normalizeSubjectXP(data.subject_xp)
    });

  } catch (error) {
    console.error("Get progress error:", error);

    return res.status(500).json({
      error: "دریافت امتیازها انجام نشد."
    });
  }
});

// ذخیره امتیازهای بازیکن
app.put("/api/progress", async (req, res) => {
  try {
    const user = await getAuthenticatedUser(req);

    if (!user) {
      return res.status(401).json({
        error: "نشست کاربری معتبر نیست. دوباره وارد شو."
      });
    }

    const totalXP = Number(req.body.totalXP);
    const subjectXP = normalizeSubjectXP(req.body.subjectXP);

    if (
      !Number.isSafeInteger(totalXP) ||
      totalXP < 0
    ) {
      return res.status(400).json({
        error: "مقدار امتیاز کل معتبر نیست."
      });
    }

    const { data, error } = await supabaseAdmin
      .from("profiles")
      .update({
        total_xp: totalXP,
        subject_xp: subjectXP
      })
      .eq("id", user.id)
      .select("total_xp, subject_xp")
      .single();

    if (error) throw error;

    return res.json({
      message: "امتیازها با موفقیت ذخیره شدند.",
      totalXP: data.total_xp,
      subjectXP: normalizeSubjectXP(data.subject_xp)
    });

  } catch (error) {
    console.error("Save progress error:", error);

    return res.status(500).json({
      error: "ذخیره امتیازها انجام نشد."
    });
  }
});
// نمایش صفحه‌های بازی
app.get("/index.html", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.get("/game.html", (req, res) => {
  res.sendFile(path.join(__dirname, "game.html"));
});

app.get("/noorino-logo.webp", (req, res) => {
  res.sendFile(path.join(__dirname, "noorino-logo.webp"));
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Noorino server running on http://localhost:${PORT}`);
});
