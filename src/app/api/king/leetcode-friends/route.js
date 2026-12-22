import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import prisma from '@/lib/prisma';
import defaultFriends from '../../../../data/friends.json';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const FRIENDS_FILE_PATH = path.join(process.cwd(), 'src', 'data', 'friends.json');
const LEETCODE_GRAPHQL = 'https://leetcode.com/graphql';
const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
};

// Server-side cache for friend stats to avoid hammering LeetCode
const statsCache = new Map();
const STATS_TTL_MS = 5 * 60 * 1000; // 5 minutes

function normalizeLeetCodeUsername(raw) {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  const match = trimmed.match(/leetcode\.com\/(?:u\/)?([^/?#]+)/i);
  const extracted = match ? match[1] : trimmed;
  return extracted.replace(/^@+/, '').replace(/\/+$/, '').trim();
}

async function readFriends() {
  if (prisma) {
    try {
      const dbFriends = await prisma.friend.findMany({
        orderBy: { createdAt: 'asc' },
      });
      if (dbFriends && dbFriends.length > 0) {
        return dbFriends;
      }

      // Only seed from friends.json once (if never seeded before)
      const seededFlag = await prisma.systemData.findUnique({
        where: { key: 'friends_seeded' },
      });
      if (seededFlag) {
        return [];
      }

      const localFriends = readFriendsFile();
      if (localFriends.length > 0) {
        for (const f of localFriends) {
          if (!f.username) continue;
          await prisma.friend.upsert({
            where: { username: f.username },
            create: {
              username: f.username,
              name: f.name || f.username,
              isUser: Boolean(f.isUser),
            },
            update: {},
          });
        }
        await prisma.systemData.upsert({
          where: { key: 'friends_seeded' },
          create: { key: 'friends_seeded', value: 'true' },
          update: { value: 'true' },
        });
        return await prisma.friend.findMany({ orderBy: { createdAt: 'asc' } });
      }
    } catch (err) {
      console.warn('Prisma readFriends fallback:', err.message);
    }
  }
  return readFriendsFile();
}

function readFriendsFile() {
  try {
    if (fs.existsSync(FRIENDS_FILE_PATH)) {
      const content = fs.readFileSync(FRIENDS_FILE_PATH, 'utf-8');
      return JSON.parse(content);
    }
  } catch (err) {
    console.error('Error reading friends file:', err);
  }
  return defaultFriends;
}

function writeFriendsFile(friends) {
  try {
    fs.writeFileSync(FRIENDS_FILE_PATH, JSON.stringify(friends, null, 2), 'utf-8');
    return true;
  } catch (err) {
    if (!process.env.DATABASE_URL) {
      console.error('Error writing friends file:', err);
    }
    return false;
  }
}

const STATS_QUERY = `
  query getUserProfile($username: String!) {
    matchedUser(username: $username) {
      username
      profile {
        realName
        userAvatar
        ranking
        reputation
      }
      submitStats {
        acSubmissionNum {
          difficulty
          count
        }
      }
    }
  }
`;

async function fetchUserStats(username, sessionCookie = '') {
  const cleanUsername = normalizeLeetCodeUsername(username);
  if (!cleanUsername) return { status: 'invalid', data: null };

  const cacheKey = cleanUsername.toLowerCase();
  const cached = statsCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < STATS_TTL_MS) {
    return { status: 'ok', data: cached.data };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

  const headers = {
    'Content-Type': 'application/json',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    Referer: 'https://leetcode.com/',
    Origin: 'https://leetcode.com',
  };

  if (sessionCookie) {
    headers['Cookie'] = `LEETCODE_SESSION=${sessionCookie}`;
  }

  try {
    const res = await fetch(LEETCODE_GRAPHQL, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query: STATS_QUERY, variables: { username: cleanUsername } }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!res.ok) {
      return { status: 'network_or_ratelimit', data: null, httpStatus: res.status };
    }

    const json = await res.json();
    const matched = json.data?.matchedUser;
    if (!matched) {
      return { status: 'not_found', data: null };
    }

    const acNums = matched.submitStats?.acSubmissionNum || [];
    const findCount = (diff) => {
      const entry = acNums.find((d) => d.difficulty.toLowerCase() === diff.toLowerCase());
      return entry ? entry.count : 0;
    };

    const stats = {
      username: matched.username,
      realName: matched.profile?.realName || matched.username,
      avatar: matched.profile?.userAvatar || '',
      ranking: matched.profile?.ranking || '--',
      reputation: matched.profile?.reputation || 0,
      totalSolved: findCount('all'),
      easySolved: findCount('easy'),
      mediumSolved: findCount('medium'),
      hardSolved: findCount('hard'),
    };

    statsCache.set(cacheKey, { data: stats, timestamp: Date.now() });
    return { status: 'ok', data: stats };
  } catch (err) {
    clearTimeout(timeoutId);
    return { status: 'network_or_ratelimit', data: null, error: err.message };
  }
}

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const sessionCookie = searchParams.get('session') || process.env.LEETCODE_SESSION || '';

  const friends = await readFriends();

  const results = await Promise.all(
    friends.map(async (friend) => {
      const result = await fetchUserStats(friend.username, sessionCookie);
      if (result.status === 'ok' && result.data) {
        return {
          ...result.data,
          username: friend.username, // Preserve exact stored username for reliable delete lookup
          leetcodeUsername: result.data.username,
          name: friend.name || result.data.realName,
          isUser: friend.isUser || friend.username.toLowerCase() === 'vivek_pawar-3010',
        };
      }
      return {
        username: friend.username,
        name: friend.name || friend.username,
        isUser: friend.isUser || false,
        totalSolved: friend.totalSolved || 0,
        easySolved: friend.easySolved || 0,
        mediumSolved: friend.mediumSolved || 0,
        hardSolved: friend.hardSolved || 0,
        ranking: friend.ranking || '--',
        avatar: '',
        fetchFailed: true,
      };
    })
  );

  results.sort((a, b) => b.totalSolved - a.totalSolved);

  const leaderboard = results.map((item, index) => ({
    ...item,
    leaderboardRank: index + 1,
  }));

  return NextResponse.json(
    {
      leaderboard,
      totalTracked: friends.length,
      sessionConfigured: Boolean(sessionCookie),
      sessionNote: sessionCookie
        ? 'LeetCode session cookie detected. Public and authenticated queries active.'
        : 'Using public LeetCode GraphQL statistics. LeetCode has no public friend-graph endpoint; tracking custom roster.',
      fetchedAt: Date.now(),
    },
    { headers: NO_STORE_HEADERS }
  );
}

export async function POST(request) {
  try {
    const body = await request.json();
    const currentFriends = await readFriends();

    if (body.action === 'add') {
      const username = normalizeLeetCodeUsername(body.username);
      if (!username) {
        return NextResponse.json({ error: 'Username is required' }, { status: 400, headers: NO_STORE_HEADERS });
      }

      if (currentFriends.some((f) => f.username.toLowerCase() === username.toLowerCase())) {
        return NextResponse.json(
          { error: `"${username}" is already in your friends list` },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }

      const lookup = await fetchUserStats(username);
      if (lookup.status === 'not_found') {
        return NextResponse.json(
          { error: `LeetCode user "${username}" does not exist. Check the exact username.` },
          { status: 404, headers: NO_STORE_HEADERS }
        );
      }

      const stats = lookup.data || {
        username,
        realName: body.name?.trim() || username,
        totalSolved: 0,
        easySolved: 0,
        mediumSolved: 0,
        hardSolved: 0,
        ranking: '--',
        avatar: '',
      };

      const newFriend = {
        username: stats.username || username,
        name: body.name?.trim() || stats.realName || username,
        isUser: false,
      };

      if (prisma) {
        try {
          await prisma.systemData.upsert({
            where: { key: 'friends_seeded' },
            create: { key: 'friends_seeded', value: 'true' },
            update: { value: 'true' },
          });

          const existing = await prisma.friend.findFirst({
            where: { username: { equals: newFriend.username, mode: 'insensitive' } },
          });

          if (existing) {
            await prisma.friend.update({
              where: { id: existing.id },
              data: {
                name: newFriend.name,
                totalSolved: stats.totalSolved || 0,
                easySolved: stats.easySolved || 0,
                mediumSolved: stats.mediumSolved || 0,
                hardSolved: stats.hardSolved || 0,
                ranking: String(stats.ranking || '--'),
              },
            });
          } else {
            await prisma.friend.create({
              data: {
                username: newFriend.username,
                name: newFriend.name,
                isUser: false,
                totalSolved: stats.totalSolved || 0,
                easySolved: stats.easySolved || 0,
                mediumSolved: stats.mediumSolved || 0,
                hardSolved: stats.hardSolved || 0,
                ranking: String(stats.ranking || '--'),
              },
            });
          }
        } catch (err) {
          console.error('Prisma addFriend error:', err.message);
          if (process.env.DATABASE_URL) {
            return NextResponse.json(
              { error: `Database save failed: ${err.message}` },
              { status: 500, headers: NO_STORE_HEADERS }
            );
          }
        }
      }

      const updated = [...currentFriends, newFriend];
      writeFriendsFile(updated);

      const note =
        lookup.status === 'ok'
          ? `Added ${newFriend.username} (${stats.totalSolved} solved questions)`
          : `Added ${newFriend.username} (LeetCode temporarily throttled live stats — will sync on refresh)`;

      return NextResponse.json(
        {
          success: true,
          message: note,
          friend: { ...stats, ...newFriend },
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    if (body.action === 'delete') {
      const username = normalizeLeetCodeUsername(body.username);
      if (!username) {
        return NextResponse.json({ error: 'Username is required' }, { status: 400, headers: NO_STORE_HEADERS });
      }
      if (username.toLowerCase() === 'vivek_pawar-3010') {
        return NextResponse.json(
          { error: 'Cannot remove your own profile' },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }

      if (prisma) {
        try {
          await prisma.systemData.upsert({
            where: { key: 'friends_seeded' },
            create: { key: 'friends_seeded', value: 'true' },
            update: { value: 'true' },
          });
          await prisma.friend.deleteMany({
            where: { username: { equals: username, mode: 'insensitive' } },
          });
        } catch (err) {
          console.error('Prisma deleteFriend error:', err.message);
          if (process.env.DATABASE_URL) {
            return NextResponse.json(
              { error: `Database delete failed: ${err.message}` },
              { status: 500, headers: NO_STORE_HEADERS }
            );
          }
        }
      }

      statsCache.delete(username.toLowerCase());
      const updated = currentFriends.filter((f) => f.username.toLowerCase() !== username.toLowerCase());
      writeFriendsFile(updated);

      return NextResponse.json(
        { success: true, message: `Removed ${username} successfully` },
        { headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json({ error: 'Invalid action' }, { status: 400, headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500, headers: NO_STORE_HEADERS });
  }
}
