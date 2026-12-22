import { NextResponse } from 'next/server';
import {
  getTasks,
  addTask,
  updateTask,
  updateTaskStatus,
  deleteTask,
  checkInStreak,
  updateStreakGoal,
  evaluateSundayPoints,
  resetWeeklyPoints,
  getStreakEvaluations,
  seedCoreHabits,
  updateHabitMeta,
} from '@/lib/data';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
};

export async function GET() {
  try {
    const tasks = await getTasks();
    const evaluations = await getStreakEvaluations();
    return NextResponse.json({ tasks, evaluations }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500, headers: NO_STORE_HEADERS });
  }
}

export async function POST(request) {
  try {
    const body = await request.json();

    // 0. Seed or Reset the 5 Core Atomic Habits (From Notebook)
    if (body.action === 'seed_core_habits') {
      const tasks = await seedCoreHabits();
      return NextResponse.json(
        { success: true, tasks, message: '5 Core Habit Pillars seeded successfully!' },
        { headers: NO_STORE_HEADERS }
      );
    }

    // 1. Add Task (General or Streak with max 5 enforcement & custom fields)
    if (body.action === 'add') {
      try {
        const newTask = await addTask({
          title: body.title,
          category: body.category,
          priority: body.priority,
          dueDate: body.dueDate,
          goalDays: body.goalDays,
          dailyLog: body.dailyLog,
          fields: body.fields,
        });
        const tasks = await getTasks();
        return NextResponse.json({ success: true, tasks, task: newTask }, { headers: NO_STORE_HEADERS });
      } catch (err) {
        return NextResponse.json({ error: err.message }, { status: 400, headers: NO_STORE_HEADERS });
      }
    }

    // 1b. Update Task fields (title, category, priority, status, dueDate, goalDays, habit metadata)
    if (body.action === 'update_task') {
      if (!body.id) {
        return NextResponse.json({ error: 'Task ID is required.' }, { status: 400, headers: NO_STORE_HEADERS });
      }
      const tasks = await updateTask(body.id, body.task || body);
      return NextResponse.json({ success: true, tasks }, { headers: NO_STORE_HEADERS });
    }

    // 2. Check In Streak with dynamic fields, numbers done, topics list & daily log
    if (body.action === 'check_in') {
      if (!body.id) {
        return NextResponse.json({ error: 'Task ID is required for streak check-in.' }, { status: 400, headers: NO_STORE_HEADERS });
      }
      const tasks = await checkInStreak(
        body.id,
        body.dailyLog,
        body.date,
        body.fieldValues,
        body.topics,
        body.numberDone,
        body.nextDayQueue,
        body.completedTopic
      );
      return NextResponse.json({ success: true, tasks }, { headers: NO_STORE_HEADERS });
    }

    // 3. Update Habit Metadata (topicsMasterList, nextDayQueue, timerMinutes)
    if (body.action === 'update_habit_meta') {
      if (!body.id) {
        return NextResponse.json({ error: 'Task ID is required to update habit metadata.' }, { status: 400, headers: NO_STORE_HEADERS });
      }
      const tasks = await updateHabitMeta(body.id, body.meta || {});
      return NextResponse.json({ success: true, tasks }, { headers: NO_STORE_HEADERS });
    }

    // 4. Update Streak Goal Days
    if (body.action === 'update_goal') {
      if (!body.id || !body.goalDays) {
        return NextResponse.json({ error: 'Task ID and goal days required.' }, { status: 400, headers: NO_STORE_HEADERS });
      }
      const tasks = await updateStreakGoal(body.id, body.goalDays);
      return NextResponse.json({ success: true, tasks }, { headers: NO_STORE_HEADERS });
    }

    // 5. Sunday Gemini AI Points Evaluation & Reset
    if (body.action === 'evaluate_sunday_points') {
      const result = await evaluateSundayPoints();
      return NextResponse.json(
        {
          success: true,
          evaluation: result.evaluation,
          tasks: result.tasks,
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    // 6. Reset Weekly Points to Zero
    if (body.action === 'reset_weekly_points') {
      const tasks = await resetWeeklyPoints();
      return NextResponse.json({ success: true, tasks }, { headers: NO_STORE_HEADERS });
    }

    // 7. Update Status (General workflow tasks)
    if (body.action === 'update_status') {
      const tasks = await updateTaskStatus(body.id, body.status);
      return NextResponse.json({ success: true, tasks }, { headers: NO_STORE_HEADERS });
    }

    // 8. Delete Task
    if (body.action === 'delete') {
      const tasks = await deleteTask(body.id);
      return NextResponse.json({ success: true, tasks }, { headers: NO_STORE_HEADERS });
    }

    return NextResponse.json({ error: 'Invalid action' }, { status: 400, headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500, headers: NO_STORE_HEADERS });
  }
}
