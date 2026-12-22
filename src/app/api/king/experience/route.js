import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import fs from "fs";
import path from "path";

const EXPERIENCE_FILE = path.join(process.cwd(), "src", "data", "experience.json");

function readExperienceFile() {
  try {
    if (fs.existsSync(EXPERIENCE_FILE)) {
      return JSON.parse(fs.readFileSync(EXPERIENCE_FILE, "utf-8"));
    }
  } catch (err) {
    console.error("Error reading experience.json:", err);
  }
  return { internships: [], achievements: [], careerTimeline: [] };
}

function writeExperienceFile(data) {
  try {
    fs.writeFileSync(EXPERIENCE_FILE, JSON.stringify(data, null, 2), "utf-8");
  } catch (err) {
    if (!process.env.DATABASE_URL) {
      console.error("Error writing experience.json:", err);
    }
  }
}

async function getExperienceData() {
  if (prisma) {
    try {
      const items = await prisma.experienceItem.findMany({
        orderBy: { order: "asc" },
      });
      if (items && items.length > 0) {
        const internships = [];
        const achievements = [];
        for (const item of items) {
          if (item.type === "internship") {
            let parsedHighlights = [];
            try {
              parsedHighlights = item.highlights
                ? item.highlights.startsWith("[")
                  ? JSON.parse(item.highlights)
                  : [item.highlights]
                : [];
            } catch {
              parsedHighlights = item.highlights ? [item.highlights] : [];
            }
            const techArr = item.tech ? item.tech.split(",").map((t) => t.trim()).filter(Boolean) : [];
            internships.push({
              id: item.id,
              role: item.role || "",
              company: item.company || "",
              period: item.period || "",
              location: item.location || "Remote / Hybrid",
              type: item.category || "Internship",
              description: item.description || "",
              highlights: parsedHighlights,
              contributions: parsedHighlights,
              tech: techArr,
              skills: techArr,
              icon: item.icon || "Briefcase",
              certificateUrl: item.certificateUrl || "",
              verified: true,
            });
          } else if (item.type === "achievement") {
            achievements.push({
              id: item.id,
              title: item.title || "",
              subtitle: item.subtitle || "",
              issuer: item.subtitle || "",
              date: item.period || "",
              description: item.description || "",
              category: item.category || "Milestone",
              badge: item.badge || "Verified",
              icon: item.icon || "Trophy",
              color: item.color || "#38bdf8",
              credentialUrl: item.certificateUrl || "",
            });
          }
        }
        return { internships, achievements, careerTimeline: [] };
      }
    } catch (e) {
      console.warn("Prisma getExperience fallback:", e.message);
    }
  }
  return readExperienceFile();
}

export async function GET() {
  const data = await getExperienceData();
  return NextResponse.json(data);
}

export async function POST(req) {
  try {
    const body = await req.json();
    const data = await getExperienceData();
    const { action } = body;

    if (
      action === "save_internship" ||
      action === "add_internship" ||
      action === "update_internship"
    ) {
      const item = body.internship;
      if (!item || !item.company || !item.role) {
        return NextResponse.json({ error: "Company and role are required." }, { status: 400 });
      }

      const id = body.id || item.id || `internship-${Date.now()}`;
      const rawHighlights = item.highlights ?? item.contributions ?? [];
      const highlightsArr = Array.isArray(rawHighlights)
        ? rawHighlights
        : typeof rawHighlights === "string"
        ? rawHighlights.split("\n").map((s) => s.trim()).filter(Boolean)
        : [];

      const rawTech = item.tech ?? item.skills ?? [];
      const techArr = Array.isArray(rawTech)
        ? rawTech
        : typeof rawTech === "string"
        ? rawTech.split(",").map((t) => t.trim()).filter(Boolean)
        : [];

      const entry = {
        id,
        role: item.role,
        company: item.company,
        period: item.period || "2025 – 2026",
        location: item.location || "Remote / Hybrid",
        type: item.type || "Internship",
        description: item.description || "",
        highlights: highlightsArr,
        contributions: highlightsArr,
        tech: techArr,
        skills: techArr,
        icon: item.icon || "Briefcase",
        certificateUrl: item.certificateUrl || "",
        verified: item.verified !== undefined ? Boolean(item.verified) : true,
      };

      const existingIndex = data.internships.findIndex((i) => i.id === id);
      if (existingIndex >= 0) {
        data.internships[existingIndex] = entry;
      } else {
        data.internships.unshift(entry);
      }

      if (prisma) {
        try {
          await prisma.experienceItem.upsert({
            where: { id },
            create: {
              id,
              type: "internship",
              role: entry.role,
              company: entry.company,
              period: entry.period,
              location: entry.location,
              category: entry.type,
              description: entry.description,
              highlights: JSON.stringify(entry.highlights),
              tech: entry.tech.join(", "),
              icon: entry.icon,
              certificateUrl: entry.certificateUrl,
              order: 0,
            },
            update: {
              role: entry.role,
              company: entry.company,
              period: entry.period,
              location: entry.location,
              category: entry.type,
              description: entry.description,
              highlights: JSON.stringify(entry.highlights),
              tech: entry.tech.join(", "),
              icon: entry.icon,
              certificateUrl: entry.certificateUrl,
            },
          });
        } catch (e) {
          console.error("Prisma save_internship error:", e.message);
          if (process.env.DATABASE_URL) {
            return NextResponse.json({ error: `Database save failed: ${e.message}` }, { status: 500 });
          }
        }
      }

      writeExperienceFile(data);
      return NextResponse.json({
        success: true,
        internships: data.internships,
        achievements: data.achievements,
        experience: data,
      });
    }

    if (action === "delete_internship") {
      const { id } = body;
      data.internships = data.internships.filter((i) => i.id !== id);

      if (prisma) {
        try {
          await prisma.experienceItem.deleteMany({ where: { id } });
        } catch (e) {
          console.error("Prisma delete_internship error:", e.message);
          if (process.env.DATABASE_URL) {
            return NextResponse.json({ error: `Database delete failed: ${e.message}` }, { status: 500 });
          }
        }
      }

      writeExperienceFile(data);
      return NextResponse.json({
        success: true,
        internships: data.internships,
        achievements: data.achievements,
        experience: data,
      });
    }

    if (
      action === "save_achievement" ||
      action === "add_achievement" ||
      action === "update_achievement"
    ) {
      const item = body.achievement;
      if (!item || !item.title) {
        return NextResponse.json({ error: "Title is required." }, { status: 400 });
      }

      const id = body.id || item.id || `achievement-${Date.now()}`;
      const subtitleVal = item.subtitle || item.issuer || "";
      const entry = {
        id,
        title: item.title,
        subtitle: subtitleVal,
        issuer: subtitleVal,
        date: item.date || "",
        description: item.description || "",
        category: item.category || "Milestone",
        badge: item.badge || "Verified",
        icon: item.icon || "Trophy",
        color: item.color || "#38bdf8",
        credentialUrl: item.credentialUrl || "",
      };

      const existingIndex = data.achievements.findIndex((a) => a.id === id);
      if (existingIndex >= 0) {
        data.achievements[existingIndex] = entry;
      } else {
        data.achievements.unshift(entry);
      }

      if (prisma) {
        try {
          await prisma.experienceItem.upsert({
            where: { id },
            create: {
              id,
              type: "achievement",
              title: entry.title,
              subtitle: entry.subtitle,
              period: entry.date,
              description: entry.description,
              category: entry.category,
              badge: entry.badge,
              icon: entry.icon,
              color: entry.color,
              certificateUrl: entry.credentialUrl,
              order: 0,
            },
            update: {
              title: entry.title,
              subtitle: entry.subtitle,
              period: entry.date,
              description: entry.description,
              category: entry.category,
              badge: entry.badge,
              icon: entry.icon,
              color: entry.color,
              certificateUrl: entry.credentialUrl,
            },
          });
        } catch (e) {
          console.error("Prisma save_achievement error:", e.message);
          if (process.env.DATABASE_URL) {
            return NextResponse.json({ error: `Database save failed: ${e.message}` }, { status: 500 });
          }
        }
      }

      writeExperienceFile(data);
      return NextResponse.json({
        success: true,
        internships: data.internships,
        achievements: data.achievements,
        experience: data,
      });
    }

    if (action === "delete_achievement") {
      const { id } = body;
      data.achievements = data.achievements.filter((a) => a.id !== id);

      if (prisma) {
        try {
          await prisma.experienceItem.deleteMany({ where: { id } });
        } catch (e) {
          console.error("Prisma delete_achievement error:", e.message);
          if (process.env.DATABASE_URL) {
            return NextResponse.json({ error: `Database delete failed: ${e.message}` }, { status: 500 });
          }
        }
      }

      writeExperienceFile(data);
      return NextResponse.json({
        success: true,
        internships: data.internships,
        achievements: data.achievements,
        experience: data,
      });
    }

    return NextResponse.json({ error: "Invalid action." }, { status: 400 });
  } catch (err) {
    console.error("Experience API error:", err);
    return NextResponse.json({ error: err.message || "Internal server error" }, { status: 500 });
  }
}
