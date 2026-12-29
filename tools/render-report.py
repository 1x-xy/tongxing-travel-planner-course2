#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把课程大作业报告 Markdown 渲染为可打印的学术排版 HTML，并核对字数/章节/图表指标。"""
import html
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MD = os.path.join(ROOT, '课程大作业报告.md')
OUT = os.path.join(ROOT, '课程大作业报告.html')

CSS = """
@page { size: A4; margin: 20mm 18mm 20mm 18mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  font-family: "宋体", "SimSun", "Microsoft YaHei", serif;
  font-size: 10.5pt; line-height: 1.72; color: #1e293b; background: #fff;
}
.cover { text-align: center; padding: 90px 30px 60px; page-break-after: always; }
.cover .course { font-size: 12pt; letter-spacing: 2px; color: #0f766e; margin-bottom: 34px; }
.cover h1 { font-size: 22pt; line-height: 1.45; color: #12332f; margin: 0 0 18px; font-family: "黑体", "SimHei", sans-serif; }
.cover .sub { font-size: 12pt; color: #475569; margin-bottom: 70px; }
.cover .meta { font-size: 11.5pt; line-height: 2.4; color: #334155; border-top: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; padding: 18px 0; max-width: 560px; margin: 0 auto 50px; }
.cover .date { font-size: 11pt; color: #64748b; }
h2 {
  font-family: "黑体", "SimHei", sans-serif; font-size: 15pt; color: #0f4c46;
  border-left: 5px solid #0f766e; padding-left: 12px; margin: 28px 0 14px;
  page-break-after: avoid;
}
h3 {
  font-family: "黑体", "SimHei", sans-serif; font-size: 12pt; color: #164e63;
  margin: 20px 0 9px; page-break-after: avoid;
}
h4 { font-size: 11pt; color: #334155; margin: 14px 0 6px; }
p { margin: 0 0 10px; text-align: justify; }
strong { color: #0f3d39; }
code {
  font-family: Consolas, "Courier New", monospace; font-size: 9pt;
  background: #f1f5f9; padding: 1px 4px; border-radius: 3px; color: #0f4c46;
}
pre {
  background: #f8fafc; border: 1px solid #dbe4ec; border-left: 3px solid #0f766e;
  padding: 12px 14px; border-radius: 6px; overflow-x: auto; font-size: 9pt; line-height: 1.55;
  page-break-inside: avoid;
}
pre code { background: none; padding: 0; }
table { width: 100%; border-collapse: collapse; margin: 12px 0 16px; font-size: 9.2pt; page-break-inside: avoid; }
th, td { border: 1px solid #b8cbd0; padding: 6px 8px; vertical-align: top; text-align: left; line-height: 1.5; }
th { background: #e6f2ef; color: #0f4c46; font-family: "黑体", "SimHei", sans-serif; font-weight: 700; }
tr:nth-child(even) td { background: #fbfdfd; }
figure { margin: 14px 0 18px; text-align: center; page-break-inside: avoid; }
figure img { max-width: 100%; max-height: 155mm; border: 1px solid #dbe4ec; border-radius: 6px; }
figcaption { font-size: 9pt; color: #475569; margin-top: 6px; line-height: 1.5; }
.formula {
  background: #f8fafc; border: 1px dashed #cbd5e1; padding: 9px 14px; margin: 10px 0 14px;
  text-align: center; font-family: "Cambria Math", "Times New Roman", serif; font-size: 10.5pt;
  page-break-inside: avoid;
}
.architecture {
  background: #f8fafc; border: 1px solid #cbd5e1; padding: 12px; margin: 12px 0 10px;
  font-family: Consolas, "Courier New", monospace; font-size: 8pt; line-height: 1.45;
  white-space: pre; overflow-x: auto; page-break-inside: avoid;
}
hr { border: 0; border-top: 1px solid #e2e8f0; margin: 22px 0; }
ul, ol { margin: 0 0 10px; padding-left: 24px; }
li { margin-bottom: 5px; }
.toc { background: #f8fafc; border: 1px solid #dbe4ec; padding: 14px 20px; margin: 14px 0 22px; font-size: 10pt; }
.toc b { color: #0f4c46; }
"""


def inline(text):
    s = html.escape(text)
    s = re.sub(r'`([^`]+)`', r'<code>\1</code>', s)
    s = re.sub(r'\*\*([^*]+)\*\*', r'<strong>\1</strong>', s)
    s = re.sub(r'\[([^\]]+)\]\(([^)]+)\)', r'<a href="\2">\1</a>', s)
    return s


def render(md_text):
    lines = md_text.splitlines()
    out = []
    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]
        # 代码块
        if line.strip().startswith('```'):
            buf = []
            i += 1
            while i < n and not lines[i].strip().startswith('```'):
                buf.append(lines[i])
                i += 1
            i += 1
            lang = line.strip()[3:].strip()
            if lang == 'text' or ('┌' in '\n'.join(buf)):
                out.append('<div class="architecture">' + html.escape('\n'.join(buf)) + '</div>')
            else:
                out.append('<pre><code>' + html.escape('\n'.join(buf)) + '</code></pre>')
            continue
        # 公式块（支持单行 $$...$$ 与多行）
        if line.strip().startswith('$$'):
            s = line.strip()
            if len(s) > 4 and s.endswith('$$'):
                out.append('<div class="formula">' + html.escape(s[2:-2].strip()) + '</div>')
                i += 1
                continue
            buf = [s[2:]]
            i += 1
            while i < n and not lines[i].strip().endswith('$$'):
                buf.append(lines[i].strip())
                i += 1
            if i < n:
                buf.append(lines[i].strip().rstrip('$'))
                i += 1
            out.append('<div class="formula">' + html.escape(' '.join(buf)) + '</div>')
            continue
        # 图片
        m = re.match(r'^!\[(.*?)\]\((.*?)\)\s*$', line.strip())
        if m:
            alt, src = m.group(1), m.group(2)
            out.append('<figure><img src="' + html.escape(src) + '" alt="' + html.escape(alt) + '">'
                       + '<figcaption>' + inline(alt) + '</figcaption></figure>')
            i += 1
            continue
        # 表格
        if line.strip().startswith('|') and i + 1 < n and re.match(r'^\s*\|[\s\-:|]+\|\s*$', lines[i + 1]):
            header = [c.strip() for c in line.strip().strip('|').split('|')]
            i += 2
            rows = []
            while i < n and lines[i].strip().startswith('|'):
                rows.append([c.strip() for c in lines[i].strip().strip('|').split('|')])
                i += 1
            out.append('<table><thead><tr>' + ''.join('<th>' + inline(c) + '</th>' for c in header) + '</tr></thead><tbody>')
            for r in rows:
                out.append('<tr>' + ''.join('<td>' + inline(c) + '</td>' for c in r) + '</tr>')
            out.append('</tbody></table>')
            continue
        # 标题
        m = re.match(r'^(#{1,4})\s+(.*)$', line)
        if m:
            lvl = len(m.group(1))
            txt = m.group(2).strip()
            if lvl == 1:
                i += 1
                continue  # 封面单独渲染
            if lvl == 2 and txt.startswith('摘要'):
                out.append('<div class="toc"><b>目录</b>：一 问题背景与定义 · 二 总体架构与智能体设计 · '
                           '三 关键技术详述与选型对比 · 四 功能设计与交互 · 五 验证与实验 · '
                           '六 伦理、风险与合规 · 七 运行截图 · 八 总结与展望 · 九 参考文献 · 十 附录</div>')
            out.append('<h%d>%s</h%d>' % (lvl, inline(txt), lvl))
            i += 1
            continue
        # 分隔线与空行
        if line.strip() == '---':
            out.append('<hr>')
            i += 1
            continue
        if not line.strip():
            i += 1
            continue
        # 列表
        if re.match(r'^\s*([-*]|\d+\.)\s+', line):
            ordered = bool(re.match(r'^\s*\d+\.\s+', line))
            tag = 'ol' if ordered else 'ul'
            items = []
            while i < n and re.match(r'^\s*([-*]|\d+\.)\s+', lines[i]):
                items.append(re.sub(r'^\s*([-*]|\d+\.)\s+', '', lines[i]))
                i += 1
            out.append('<' + tag + '>' + ''.join('<li>' + inline(x) + '</li>' for x in items) + '</' + tag + '>')
            continue
        # 普通段落（合并连续行）
        buf = [line.strip()]
        i += 1
        while i < n and lines[i].strip() and not re.match(r'^(#{1,4}\s|```|\$\$|\||!\[|[-*]\s|\d+\.\s|---)', lines[i].strip()):
            buf.append(lines[i].strip())
            i += 1
        text = ' '.join(buf)
        if line.startswith('班级：'):
            out.append('<p style="text-align:center;color:#475569">' + inline(text) + '</p>')
        else:
            out.append('<p>' + inline(text) + '</p>')
    return '\n'.join(out)


def main():
    md_text = open(MD, encoding='utf-8').read()
    cjk = lambda t: len(re.findall(r'[\u4e00-\u9fff]', t))
    i9 = md_text.index('## 九、参考文献')
    i10 = md_text.index('## 十、附录')
    abstract = md_text[md_text.index('## 摘要'):md_text.index('## 一、')]
    body = md_text[:i9]
    print('全文字符 %d / 汉字 %d' % (len(md_text), cjk(md_text)))
    print('正文(摘要~第八章)汉字 %d (>=5000: %s)' % (cjk(body), cjk(body) >= 5000))
    print('全文汉字 %d (>=10000: %s)' % (cjk(md_text), cjk(md_text) >= 10000))
    print('摘要汉字 %d (<=300: %s)' % (cjk(abstract), cjk(abstract) <= 300))
    print('一级章节 %d (要求 11)' % len(re.findall(r'^## ', md_text, re.M)))
    print('参考文献 %d 篇 (要求 >=10)' % len(re.findall(r'^\[\d+\]', md_text[i9:i10], re.M)))
    print('运行截图 %d 张' % len(re.findall(r'!\[', md_text)))
    title = '基于大语言模型与约束求解的旅游规划智能体设计与实现'
    cover = """
<div class="cover">
  <div class="course">《人工智能原理与应用》课程大作业 · 选题二：旅游规划智能体</div>
  <h1>%s</h1>
  <div class="sub">系统设计与实验报告</div>
  <div class="meta">班级：数字经济2503班<br>学号：1025007569<br>姓名：夏国静<br>项目仓库：人工智能原理与应用-1025007569-夏国静-旅游规划智能体</div>
  <div class="date">2026 年 12 月 29 日</div>
</div>
""" % title
    html_doc = ('<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">'
                '<title>' + title + '</title><style>' + CSS + '</style></head><body>'
                + cover + render(md_text) + '</body></html>')
    open(OUT, 'w', encoding='utf-8').write(html_doc)
    print('已生成:', OUT)


if __name__ == '__main__':
    main()
