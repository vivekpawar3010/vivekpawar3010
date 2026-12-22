import { NextResponse } from 'next/server';
import prisma, { getPrismaInitError } from '@/lib/prisma';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request) {
  const start = Date.now();
  const hasDbUrl = Boolean(process.env.DATABASE_URL);
  const noStoreHeaders = {
    'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
    Pragma: 'no-cache',
    Expires: '0',
  };

  if (!hasDbUrl) {
    return NextResponse.json(
      {
        connected: false,
        readWriteOk: false,
        mode: 'local-json-fallback',
        latencyMs: null,
        error: 'DATABASE_URL environment variable is not configured.',
      },
      { status: 503, headers: noStoreHeaders }
    );
  }

  if (!prisma) {
    return NextResponse.json(
      {
        connected: false,
        readWriteOk: false,
        mode: 'error',
        latencyMs: null,
        error: getPrismaInitError() || 'PrismaClient failed to initialize.',
      },
      { status: 500, headers: noStoreHeaders }
    );
  }

  try {
    // 1. Verify raw connection
    await prisma.$queryRaw`SELECT 1`;

    // 2. Verify actual read + write + delete capability (catches read-only pools/schema errors)
    const probeKey = '__db_health_probe__';
    const probeVal = JSON.stringify({ ts: Date.now() });
    await prisma.systemData.upsert({
      where: { key: probeKey },
      create: { key: probeKey, value: probeVal },
      update: { value: probeVal },
    });
    const readBack = await prisma.systemData.findUnique({ where: { key: probeKey } });
    if (!readBack || readBack.value !== probeVal) {
      throw new Error('Database write verification failed: read-back mismatch.');
    }
    await prisma.systemData.delete({ where: { key: probeKey } }).catch(() => {});

    const latencyMs = Date.now() - start;

    const [
      profileCount,
      projectCount,
      skillCount,
      taskCount,
      experienceCount,
      folderCount,
      friendCount,
      messageCount,
      vaultNoteCount,
    ] = await Promise.all([
      prisma.profile.count(),
      prisma.project.count(),
      prisma.skill.count(),
      prisma.task.count(),
      prisma.experienceItem.count(),
      prisma.vaultFolderItem.count(),
      prisma.friend.count(),
      prisma.contactMessage.count(),
      prisma.vaultNote.count(),
    ]);

    return NextResponse.json(
      {
        connected: true,
        readWriteOk: true,
        mode: 'postgresql-prisma',
        latencyMs,
        checkedAt: new Date().toISOString(),
        counts: {
          profile: profileCount,
          projects: projectCount,
          skills: skillCount,
          tasks: taskCount,
          experience: experienceCount,
          vaultFolders: folderCount,
          friends: friendCount,
          messages: messageCount,
          vaultNotes: vaultNoteCount,
        },
      },
      { headers: noStoreHeaders }
    );
  } catch (err) {
    return NextResponse.json(
      {
        connected: false,
        readWriteOk: false,
        mode: 'error',
        latencyMs: Date.now() - start,
        checkedAt: new Date().toISOString(),
        error: err?.message || 'PostgreSQL connection or write test failed.',
      },
      { status: 500, headers: noStoreHeaders }
    );
  }
}
