import { Hono } from 'hono';
import { cors } from 'hono/cors';
import OpenAI from 'openai';
import { Buffer } from 'node:buffer';

// Inspired by Ice Cubes
// https://github.com/Dimillian/IceCubesApp/blob/5f052485236027c624bbcc3e7e3d5b043e05036e/Packages/Network/Sources/Network/OpenAIClient.swift#L81
const PROMPT = `What’s in this image? Be brief, it's for image alt description on a social network. Don't write in the first person.`;

function getConfig(env = {}) {
  return {
    maxTokens: Number(env.MAX_TOKENS) || 140,
    uploadLimit: Number(env.UPLOAD_LIMIT) || 10 * 1024 * 1024, // 10MB
    apiKey: env.OPENAI_API_KEY,
    model: env.OPENAI_MODEL || 'gpt-6-luna',
    baseUrl: env.OPENAI_BASE_URL,
    apiType: env.OPENAI_API_TYPE || 'responses',
  };
}

function getOpenAIClient(config) {
  return new OpenAI({
    apiKey: config.apiKey,
    baseURL: config.baseUrl,
  });
}

function getDescription(response, apiType) {
  if (apiType === 'chat') {
    return response?.choices?.[0]?.message?.content;
  }
  return response?.output_text;
}

const LANG_CODE_RE = /^[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8})*$/;

function requestVision(image_url, { lang, config }) {
  const normalizedLang = typeof lang === 'string' ? lang.trim() : '';
  const safeLang =
    normalizedLang.length > 0 &&
    normalizedLang.length <= 35 &&
    LANG_CODE_RE.test(normalizedLang)
      ? normalizedLang
      : null;
  const systemContent = safeLang
    ? `Answer only in this language (code): "${safeLang}"`
    : null;

  if (config.apiType === 'chat') {
    const messages = [];
    if (systemContent) {
      messages.push({
        role: 'system',
        content: systemContent,
      });
    }
    messages.push({
      role: 'user',
      content: [
        {
          type: 'text',
          text: PROMPT,
        },
        {
          type: 'image_url',
          image_url: {
            url: image_url,
          },
        },
      ],
    });
    return getOpenAIClient(config).chat.completions.create({
      model: config.model,
      messages,
      max_tokens: config.maxTokens,
    });
  }

  const input = [
    {
      role: 'user',
      content: [
        {
          type: 'input_text',
          text: PROMPT,
        },
        {
          type: 'input_image',
          image_url,
        },
      ],
    },
  ];
  if (systemContent) {
    input.push({
      role: 'system',
      content: systemContent,
    });
  }
  return getOpenAIClient(config).responses.create({
    model: config.model,
    input,
    max_output_tokens: config.maxTokens,
    reasoning: {
      effort: 'low',
    },
  });
}

const app = new Hono();

app.use(
  '*',
  cors({
    allowMethods: ['GET', 'POST'],
  }),
);

app.get('/', async (c) => {
  const config = getConfig(c.env);
  const image = c.req.query('image');
  const lang = c.req.query('lang');
  if (/https?:\/\//.test(image)) {
    let response;
    try {
      response = await requestVision(image, {
        lang,
        config,
      });
    } catch (error) {
      return c.json({ error: error?.message || error }, 500);
    }
    const description = getDescription(response, config.apiType);
    if (!description) {
      console.error(response);
      return c.json({ error: 'Failed to generate description' }, 500);
    }
    return c.json({ description });
  }

  return c.json({
    name: 'img-alt-api',
    model: config.model,
  });
});

// Image upload endpoint
app.post('/', async (c) => {
  const config = getConfig(c.env);
  const lang = c.req.query('lang');
  const contentLength = Number(c.req.header('content-length')) || 0;
  if (contentLength > config.uploadLimit + 1024 * 1024) {
    return c.json({ error: 'Image size too large' }, 400);
  }
  const { image } = await c.req.parseBody(); // File

  if (!image) {
    return c.json({ error: 'No image provided' }, 400);
  }
  if (!/^image\/(png|jpeg|webp|gif)$/.test(image.type)) {
    return c.json({ error: 'Invalid image type' }, 400);
  }
  if (image.size > config.uploadLimit) {
    return c.json({ error: 'Image size too large' }, 400);
  }

  const base64Image = Buffer.from(await image.arrayBuffer()).toString('base64');

  // Request to OpenAI
  let response;
  try {
    response = await requestVision(`data:${image.type};base64,${base64Image}`, {
      lang,
      config,
    });
  } catch (error) {
    return c.json({ error: error?.message || error }, 500);
  }

  const description = getDescription(response, config.apiType);
  if (!description) {
    return c.json({ error: 'Failed to generate description' }, 500);
  }

  return c.json({ description });
});

app.notFound((c) => c.json({ error: 'Not found' }, 404));

export default app;
