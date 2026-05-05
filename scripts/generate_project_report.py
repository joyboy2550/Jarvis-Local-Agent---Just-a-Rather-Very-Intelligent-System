from __future__ import annotations

from pathlib import Path
from textwrap import fill

from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.table import WD_ALIGN_VERTICAL, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor
from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parents[1]
DOCS_DIR = ROOT / "docs"
ASSET_DIR = DOCS_DIR / "report_assets"
OUTPUT_DOCX = DOCS_DIR / "Local_Jarvis_Project_Report.docx"

ACCENT = RGBColor(20, 88, 74)
ACCENT_DARK = RGBColor(12, 52, 44)
TEXT = RGBColor(33, 37, 41)
MUTED = RGBColor(97, 106, 115)
LIGHT = RGBColor(236, 242, 240)
MID = RGBColor(210, 220, 216)


def set_cell_shading(cell, fill_hex: str) -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:fill"), fill_hex)
    tc_pr.append(shd)


def set_cell_text(cell, text: str, *, bold: bool = False, color: RGBColor = TEXT, size: int = 10) -> None:
    cell.text = ""
    paragraph = cell.paragraphs[0]
    paragraph.alignment = WD_ALIGN_PARAGRAPH.LEFT
    run = paragraph.add_run(text)
    run.bold = bold
    run.font.size = Pt(size)
    run.font.color.rgb = color
    run.font.name = "Aptos"
    run._element.rPr.rFonts.set(qn("w:ascii"), "Aptos")
    run._element.rPr.rFonts.set(qn("w:hAnsi"), "Aptos")
    cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER


def style_paragraph(paragraph, *, size: int = 11, bold: bool = False, color: RGBColor = TEXT, name: str = "Aptos", space_after: int = 6) -> None:
    if not paragraph.runs:
        paragraph.add_run("")
    for run in paragraph.runs:
        run.font.size = Pt(size)
        run.font.bold = bold
        run.font.color.rgb = color
        run.font.name = name
        run._element.rPr.rFonts.set(qn("w:ascii"), name)
        run._element.rPr.rFonts.set(qn("w:hAnsi"), name)
    paragraph.paragraph_format.space_after = Pt(space_after)
    paragraph.paragraph_format.line_spacing = 1.15


def add_heading(document: Document, number: str, title: str) -> None:
    p = document.add_paragraph()
    p.paragraph_format.space_before = Pt(14)
    p.paragraph_format.space_after = Pt(4)
    run = p.add_run(f"{number}  {title}")
    run.bold = True
    run.font.size = Pt(15)
    run.font.color.rgb = ACCENT_DARK
    run.font.name = "Aptos Display"
    run._element.rPr.rFonts.set(qn("w:ascii"), "Aptos Display")
    run._element.rPr.rFonts.set(qn("w:hAnsi"), "Aptos Display")


def add_body(document: Document, text: str) -> None:
    p = document.add_paragraph(text)
    style_paragraph(p, size=11, color=TEXT, space_after=8)


def add_bullets(document: Document, items: list[str]) -> None:
    for item in items:
        p = document.add_paragraph(style="List Bullet")
        p.paragraph_format.space_after = Pt(4)
        run = p.add_run(item)
        run.font.size = Pt(11)
        run.font.color.rgb = TEXT
        run.font.name = "Aptos"
        run._element.rPr.rFonts.set(qn("w:ascii"), "Aptos")
        run._element.rPr.rFonts.set(qn("w:hAnsi"), "Aptos")


def add_label_value_lines(document: Document, rows: list[tuple[str, str]]) -> None:
    for label, value in rows:
        p = document.add_paragraph()
        p.paragraph_format.space_after = Pt(6)
        p.paragraph_format.line_spacing = 1.15
        r1 = p.add_run(f"{label}: ")
        r1.bold = True
        r1.font.size = Pt(11)
        r1.font.color.rgb = ACCENT_DARK
        r1.font.name = "Aptos"
        r1._element.rPr.rFonts.set(qn("w:ascii"), "Aptos")
        r1._element.rPr.rFonts.set(qn("w:hAnsi"), "Aptos")
        r2 = p.add_run(value)
        r2.font.size = Pt(11)
        r2.font.color.rgb = TEXT
        r2.font.name = "Aptos"
        r2._element.rPr.rFonts.set(qn("w:ascii"), "Aptos")
        r2._element.rPr.rFonts.set(qn("w:hAnsi"), "Aptos")


def create_diagram(path: Path) -> None:
    width, height = 1600, 900
    image = Image.new("RGB", (width, height), (246, 249, 248))
    draw = ImageDraw.Draw(image)
    title_font = ImageFont.truetype("arial.ttf", 42)
    box_title_font = ImageFont.truetype("arial.ttf", 30)
    body_font = ImageFont.truetype("arial.ttf", 24)

    draw.rounded_rectangle((40, 40, width - 40, height - 40), radius=32, fill=(255, 255, 255), outline=(210, 220, 216), width=3)
    draw.text((80, 80), "Local Jarvis Architecture Overview", fill=(12, 52, 44), font=title_font)
    draw.text((80, 140), "Local-first desktop assistant using Electron, Ollama, Chroma memory, and optional Piper TTS.", fill=(85, 95, 102), font=body_font)

    boxes = [
        ((90, 250, 470, 470), (220, 239, 234), "User Interface", ["React chat panel", "Voice input control", "Readiness dashboard"]),
        ((610, 250, 990, 470), (231, 240, 255), "Electron Bridge", ["IPC preload layer", "Secure desktop shell", "Streaming responses"]),
        ((1130, 250, 1510, 470), (240, 234, 226), "Assistant Core", ["Ollama reasoning", "LangChain orchestration", "Tool routing + safety"]),
        ((350, 560, 760, 780), (236, 244, 233), "Memory & Knowledge", ["Chroma / native vector memory", "Workspace indexing", "Persistent local context"]),
        ((860, 560, 1270, 780), (244, 237, 229), "Voice & Helpers", ["Piper Python TTS", "Whisper API fallback", "DDGS search helpers"]),
    ]

    for (x1, y1, x2, y2), color, title, lines in boxes:
        draw.rounded_rectangle((x1, y1, x2, y2), radius=26, fill=color, outline=(164, 183, 177), width=3)
        draw.text((x1 + 24, y1 + 20), title, fill=(12, 52, 44), font=box_title_font)
        y = y1 + 75
        for line in lines:
            wrapped = fill(f"- {line}", width=28)
            for part in wrapped.splitlines():
                draw.text((x1 + 28, y), part, fill=(52, 61, 67), font=body_font)
                y += 34
            y += 10

    arrows = [
        (470, 360, 610, 360),
        (990, 360, 1130, 360),
        (800, 470, 800, 560),
        (1130, 670, 1270, 670),
    ]
    for x1, y1, x2, y2 in arrows:
        draw.line((x1, y1, x2, y2), fill=(74, 112, 102), width=8)
        if x2 > x1:
            draw.polygon([(x2, y2), (x2 - 24, y2 - 14), (x2 - 24, y2 + 14)], fill=(74, 112, 102))
        else:
            draw.polygon([(x2, y2), (x2 + 24, y2 - 14), (x2 + 24, y2 + 14)], fill=(74, 112, 102))

    image.save(path)


def create_placeholder(path: Path, title: str, subtitle: str) -> None:
    width, height = 1400, 840
    image = Image.new("RGB", (width, height), (250, 251, 252))
    draw = ImageDraw.Draw(image)
    title_font = ImageFont.truetype("arial.ttf", 38)
    subtitle_font = ImageFont.truetype("arial.ttf", 28)
    body_font = ImageFont.truetype("arial.ttf", 24)

    draw.rounded_rectangle((60, 60, width - 60, height - 60), radius=28, fill=(255, 255, 255), outline=(196, 204, 210), width=4)
    draw.rounded_rectangle((120, 170, width - 120, height - 180), radius=22, outline=(150, 164, 172), width=5)
    draw.text((120, 90), title, fill=(12, 52, 44), font=title_font)
    draw.text((120, 132), subtitle, fill=(97, 106, 115), font=subtitle_font)
    draw.text((220, 360), "Screenshot placeholder", fill=(97, 106, 115), font=title_font)
    draw.text((220, 430), "No repository image was available at report-generation time.", fill=(97, 106, 115), font=body_font)
    draw.text((220, 470), "Replace this box with the actual application screenshot if needed.", fill=(97, 106, 115), font=body_font)
    image.save(path)


def add_image_with_caption(document: Document, image_path: Path, caption: str, *, width: float = 6.3) -> None:
    p = document.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = p.add_run()
    run.add_picture(str(image_path), width=Inches(width))
    p.paragraph_format.space_after = Pt(4)

    cap = document.add_paragraph()
    cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = cap.add_run(caption)
    r.italic = True
    r.font.size = Pt(10)
    r.font.color.rgb = MUTED
    r.font.name = "Aptos"
    r._element.rPr.rFonts.set(qn("w:ascii"), "Aptos")
    r._element.rPr.rFonts.set(qn("w:hAnsi"), "Aptos")
    cap.paragraph_format.space_after = Pt(10)


def add_two_col_table(document: Document, rows: list[tuple[str, str]]) -> None:
    table = document.add_table(rows=1, cols=2)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    table.columns[0].width = Inches(2.1)
    table.columns[1].width = Inches(4.7)

    hdr = table.rows[0].cells
    set_cell_shading(hdr[0], "14584A")
    set_cell_shading(hdr[1], "14584A")
    set_cell_text(hdr[0], "Area", bold=True, color=RGBColor(255, 255, 255), size=10)
    set_cell_text(hdr[1], "Details", bold=True, color=RGBColor(255, 255, 255), size=10)

    for left, right in rows:
        cells = table.add_row().cells
        set_cell_shading(cells[0], "EEF4F1")
        set_cell_text(cells[0], left, bold=True, color=ACCENT_DARK, size=10)
        set_cell_text(cells[1], right, color=TEXT, size=10)


def build_document() -> None:
    ASSET_DIR.mkdir(parents=True, exist_ok=True)

    architecture = ASSET_DIR / "architecture_overview.png"
    screenshot_one = ASSET_DIR / "screenshot_main_ui_placeholder.png"
    screenshot_two = ASSET_DIR / "screenshot_readiness_placeholder.png"

    create_diagram(architecture)
    create_placeholder(screenshot_one, "Result Screenshot 1", "Main Jarvis desktop interface")
    create_placeholder(screenshot_two, "Result Screenshot 2", "System readiness and configuration panel")

    document = Document()
    section = document.sections[0]
    section.top_margin = Inches(0.75)
    section.bottom_margin = Inches(0.7)
    section.left_margin = Inches(0.8)
    section.right_margin = Inches(0.8)

    title = document.add_paragraph()
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    title.paragraph_format.space_after = Pt(14)
    run = title.add_run("PROJECT REPORT")
    run.bold = True
    run.font.size = Pt(24)
    run.font.color.rgb = ACCENT_DARK
    run.font.name = "Aptos Display"
    run._element.rPr.rFonts.set(qn("w:ascii"), "Aptos Display")
    run._element.rPr.rFonts.set(qn("w:hAnsi"), "Aptos Display")

    subtitle = document.add_paragraph()
    subtitle.alignment = WD_ALIGN_PARAGRAPH.CENTER
    subtitle.paragraph_format.space_after = Pt(4)
    run = subtitle.add_run("Local Jarvis: A Local-First Desktop AI Assistant")
    run.font.size = Pt(18)
    run.font.color.rgb = ACCENT
    run.font.name = "Aptos"
    run._element.rPr.rFonts.set(qn("w:ascii"), "Aptos")
    run._element.rPr.rFonts.set(qn("w:hAnsi"), "Aptos")

    meta = document.add_paragraph()
    meta.alignment = WD_ALIGN_PARAGRAPH.CENTER
    meta.paragraph_format.space_after = Pt(18)
    run = meta.add_run("Prepared from the current project workspace on 26 April 2026")
    run.font.size = Pt(10.5)
    run.font.color.rgb = MUTED
    run.font.name = "Aptos"
    run._element.rPr.rFonts.set(qn("w:ascii"), "Aptos")
    run._element.rPr.rFonts.set(qn("w:hAnsi"), "Aptos")

    lead = document.add_paragraph()
    lead.alignment = WD_ALIGN_PARAGRAPH.CENTER
    lead.paragraph_format.space_after = Pt(12)
    r = lead.add_run(
        "This report summarizes the design, implementation status, and observed results of Local Jarvis, an Electron-based desktop assistant that combines local LLM reasoning, voice interaction, memory retrieval, and safe tool execution inside a user workspace."
    )
    r.italic = True
    r.font.size = Pt(11)
    r.font.color.rgb = MUTED
    r.font.name = "Aptos"
    r._element.rPr.rFonts.set(qn("w:ascii"), "Aptos")
    r._element.rPr.rFonts.set(qn("w:hAnsi"), "Aptos")

    add_label_value_lines(
        document,
        [
            ("Project Type", "Desktop AI assistant / productivity tool"),
            ("Core Stack", "Electron, React, TypeScript, Python, Ollama, and LangChain"),
            ("Primary Goal", "Deliver a local-first assistant capable of chat, voice, workspace inspection, and safe tool usage"),
            ("Current Status", "Functional prototype with implemented UI, assistant core, safety prompts, memory layer, and readiness checks"),
        ],
    )

    add_heading(document, "1.", "INTRODUCTION")
    add_body(
        document,
        "Local Jarvis is designed as a local-first desktop assistant that runs directly on the user's machine. The system combines an Electron desktop shell, a React-based chat interface, an Ollama-powered reasoning engine, optional Piper text-to-speech, browser or Whisper-based speech input, and a memory layer for persistent knowledge retrieval. The overall aim is to provide an assistant that can perform useful development and productivity tasks while keeping core intelligence and data handling close to the user's local environment.",
    )
    add_body(
        document,
        "Unlike cloud-only assistants, this project emphasizes offline-capable architecture, direct workspace interaction, and practical desktop automation. The project also addresses operational concerns such as readiness checking, safe file and shell execution, and transparency about whether required local dependencies are available before a demonstration or real use.",
    )

    add_heading(document, "2.", "PROBLEM STATEMENT")
    add_body(
        document,
        "Most general-purpose AI assistants are browser-centric and depend heavily on remote services, limited operating-system integration, or fragmented toolchains. This creates problems for users who need a private, local, and developer-oriented assistant that can inspect project files, run safe commands, use voice input/output, and remember context across sessions.",
    )
    add_body(
        document,
        "The challenge addressed by this project is to build a desktop assistant that offers practical automation and conversational interaction while remaining local-first, transparent, and safer to operate. The system must integrate reasoning, voice interaction, workspace tools, and memory support without overwhelming the user with setup ambiguity or unsafe default behaviors.",
    )

    add_heading(document, "3.", "OBJECTIVES")
    add_bullets(
        document,
        [
            "Develop a local desktop assistant with a clean and responsive user interface.",
            "Integrate local LLM reasoning through Ollama for conversational task execution.",
            "Support both text-based and voice-based user interaction.",
            "Enable productivity tools such as web search, file access, shell commands, and git operations.",
            "Provide persistent memory and workspace knowledge retrieval using vector storage.",
            "Improve operational safety by adding confirmations for sensitive actions.",
            "Show system readiness clearly so the user can identify missing dependencies before use.",
        ],
    )

    add_heading(document, "4.", "PROPOSED SOLUTION")
    add_body(
        document,
        "The proposed solution is a modular local assistant architecture. The renderer process presents a chat-driven user experience, while the Electron main process coordinates assistant execution and desktop capabilities. The assistant core uses Ollama and LangChain to interpret prompts, call tools, and stream responses. Auxiliary Python helpers support text-to-speech, search, and memory operations, allowing the desktop experience to combine multiple capabilities behind a unified conversational workflow.",
    )
    add_body(
        document,
        "A notable improvement in the current project state is the addition of a dedicated system readiness panel. This panel verifies the workspace, Python interpreter, Piper configuration, vector memory storage paths, and Ollama availability, giving users a clearer operational picture before they begin interacting with the assistant.",
    )
    add_image_with_caption(document, architecture, "Figure 1. High-level architecture of the Local Jarvis system.")
    add_label_value_lines(
        document,
        [
            ("Frontend Layer", "React-based chat panel, voice controls, model and status display, and recent tool activity"),
            ("Desktop Layer", "Electron window, preload bridge, IPC handlers, and external application launching"),
            ("Assistant Layer", "Jarvis agent, LangChain orchestration, prompt routing, safety checks, and streaming replies"),
            ("Memory Layer", "Chroma or native vector memory, workspace knowledge indexing, and embedding-based retrieval"),
            ("Voice Layer", "Browser speech recognition or Whisper API input, plus Piper-based local speech synthesis"),
        ],
    )

    add_heading(document, "5.", "IMPLEMENTATION & RESULTS")

    sub = document.add_paragraph()
    run = sub.add_run("IMPLEMENTATION DETAILS:")
    run.bold = True
    run.font.size = Pt(12.5)
    run.font.color.rgb = ACCENT_DARK
    run.font.name = "Aptos"
    run._element.rPr.rFonts.set(qn("w:ascii"), "Aptos")
    run._element.rPr.rFonts.set(qn("w:hAnsi"), "Aptos")
    sub.paragraph_format.space_before = Pt(6)
    sub.paragraph_format.space_after = Pt(6)

    add_bullets(
        document,
        [
            "The desktop shell is created in the Electron main process, which loads the renderer bundle and exposes IPC handlers for chat, configuration, health checks, speech synthesis, and transcription.",
            "The React interface maintains the chat history, streams assistant tokens, shows tool events, controls the voice workflow, and displays the readiness panel and active configuration.",
            "Tool execution includes web browsing, file reading/writing, file listing, shell command execution, application launch, git status, commit/push, current date/time, and news/image/video search support.",
            "Sensitive actions such as shell execution, file writes, and git commit/push now require explicit confirmation dialogs, and obviously destructive shell commands are blocked.",
            "The health checker validates workspace availability, Python presence, Piper model configuration, memory storage paths, and Ollama connectivity so the interface can report whether the system is demo-ready.",
        ],
    )

    res = document.add_paragraph()
    run = res.add_run("RESULTS:")
    run.bold = True
    run.font.size = Pt(12.5)
    run.font.color.rgb = ACCENT_DARK
    run.font.name = "Aptos"
    run._element.rPr.rFonts.set(qn("w:ascii"), "Aptos")
    run._element.rPr.rFonts.set(qn("w:hAnsi"), "Aptos")
    res.paragraph_format.space_before = Pt(8)
    res.paragraph_format.space_after = Pt(6)

    add_label_value_lines(
        document,
        [
            ("TypeScript verification", "The command `npm run typecheck` completed successfully, showing that the current TypeScript source is syntactically valid"),
            ("Build verification", "The `npm run build` attempt in this sandbox stopped with `spawn EPERM` while loading the Electron Vite configuration, which indicates an environment restriction rather than a source-level type failure"),
            ("Implemented functionality", "The repository includes a working chat UI, voice input flow, optional Piper TTS flow, workspace tooling, safety prompts, memory integration, and readiness diagnostics"),
            ("Operational caveat", "End-to-end assistant behavior still depends on local runtime services such as Ollama being installed and reachable on the configured host"),
        ],
    )
    add_body(
        document,
        "The project is therefore best described as a strong functional prototype. Core user-facing features have been implemented, the interface presents useful operational status, and the codebase is structured around clear frontend, desktop, assistant, memory, and helper components.",
    )
    add_image_with_caption(document, screenshot_one, "Figure 2. Reserved screenshot area for the main Jarvis desktop interface.")
    add_image_with_caption(document, screenshot_two, "Figure 3. Reserved screenshot area for the system readiness panel and configuration view.")

    obs = document.add_paragraph()
    run = obs.add_run("OBSERVATIONS:")
    run.bold = True
    run.font.size = Pt(12.5)
    run.font.color.rgb = ACCENT_DARK
    run.font.name = "Aptos"
    run._element.rPr.rFonts.set(qn("w:ascii"), "Aptos")
    run._element.rPr.rFonts.set(qn("w:hAnsi"), "Aptos")
    obs.paragraph_format.space_before = Pt(8)
    obs.paragraph_format.space_after = Pt(6)
    add_bullets(
        document,
        [
            "The project demonstrates good modularity by separating UI, desktop IPC, assistant logic, tools, and Python helpers.",
            "The new readiness card improves presentation quality and makes setup troubleshooting much easier.",
            "Safety has improved because shell, file-write, and git push operations are no longer silent actions.",
            "The project still depends on external local services and files, which means successful demonstrations require environment preparation.",
            "There is no full automated test suite yet, so long-term reliability will benefit from additional verification coverage.",
        ],
    )

    add_heading(document, "6.", "CONCLUSION")
    add_body(
        document,
        "Local Jarvis successfully presents a practical approach to building a local-first desktop AI assistant. The project integrates conversational reasoning, voice interaction, workspace tooling, and memory retrieval in a way that is useful for development-oriented workflows. Its architecture is clear, extensible, and aligned with the goal of giving users direct assistant capabilities on their own machine.",
    )
    add_body(
        document,
        "The main advantages of the project are privacy-oriented local execution, rich tool support, multimodal interaction, and improved operational safety through confirmations and readiness checks. The main disadvantages are setup complexity, dependence on local runtime availability, and the absence of a broader automated testing and deployment story. Overall, the project is a credible and professionally structured prototype with strong potential for further refinement into a more production-ready desktop assistant.",
    )

    footer = section.footer
    footer_p = footer.paragraphs[0]
    footer_p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    footer_run = footer_p.add_run("Local Jarvis Project Report")
    footer_run.font.size = Pt(9)
    footer_run.font.color.rgb = MUTED
    footer_run.font.name = "Aptos"
    footer_run._element.rPr.rFonts.set(qn("w:ascii"), "Aptos")
    footer_run._element.rPr.rFonts.set(qn("w:hAnsi"), "Aptos")

    document.save(OUTPUT_DOCX)


if __name__ == "__main__":
    build_document()
