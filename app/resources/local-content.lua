-- Resolve images solely from validated attachments or the uploaded Word document.
local manifest = os.getenv("MDWORD_IMAGE_MANIFEST")
local images = {}
if manifest then
  local file = assert(io.open(manifest, "rb"))
  images = pandoc.json.decode(file:read("*a"))
  file:close()
end
local mode = os.getenv("MDWORD_IMAGE_MODE")
local import_word = os.getenv("MDWORD_IMPORT_WORD") == "1"
local media_bytes = 0
local media_count = 0
local imported_images = {}

local function embedded_image(path)
  if imported_images[path] then
    return imported_images[path]
  end
  local mime, data = pandoc.mediabag.lookup(path)
  local png = mime == "image/png" and data and data:sub(1, 8) == "\137PNG\r\n\26\n"
  local jpeg = (mime == "image/jpeg" or mime == "image/jpg") and data and data:sub(1, 2) == "\255\216"
  if not (png or jpeg) or #data > 5 * 1024 * 1024 or
      media_bytes + #data > 12 * 1024 * 1024 or media_count >= 20 then
    return nil
  end
  media_bytes = media_bytes + #data
  media_count = media_count + 1
  local entry = { uri = pandoc.mediabag.make_data_uri(png and "image/png" or "image/jpeg", data) }
  imported_images[path] = entry
  return entry
end

function Link(link)
  local target = link.target:lower()
  if target:match("^https?://") or target:match("^mailto:") or target:match("^#") then
    return link
  end
  return link.content
end

function Image(image)
  if mode ~= "description" then
    local entry = images[image.src] or (import_word and embedded_image(image.src))
    if entry then
      image.src = mode == "archive" and entry.path or entry.uri
      if mode == "archive" then
        image.attributes = {}
      end
      return image
    end
  end
  if mode ~= "description" then
    io.stderr:write("mdflow:missing-image\n")
  end
  local description = pandoc.utils.stringify(image.caption)
  if description == "" then
    description = "Image"
  else
    description = "Image: " .. description
  end
  local text = pandoc.Emph({pandoc.Str(description)})
  if mode == "preview" and not import_word then
    return pandoc.Span({text}, pandoc.Attr("", {"missing-image"}, {["data-image-target"] = image.src}))
  end
  return text
end

function RawInline()
  return {}
end

function RawBlock()
  return {}
end

local paragraph_choices = {
  align = {left = true, center = true, right = true, justify = true},
  spacing = {["100"] = true, ["115"] = true, ["150"] = true, ["200"] = true},
  indent = {["0"] = true, ["360"] = true, ["720"] = true, ["1080"] = true},
}

local function paragraph_option(element, key)
  local value = element.attributes["mdword-" .. key] or element.attributes["data-mdword-" .. key]
  return paragraph_choices[key][value] and value or "default"
end

local function paragraph_style(align, spacing, indent)
  return "MdWordP-" .. align .. "-" .. spacing .. "-" .. indent
end

local alerts = {note = true, tip = true, important = true, warning = true, caution = true}

local function color_code(value)
  return value and value:match("^#%x%x%x%x%x%x$") and value:sub(2):upper() or "auto"
end

local function format_span(span)
  local color = color_code(span.attributes["mdword-color"] or span.attributes["data-mdword-color"])
  local fill = color_code(span.attributes["mdword-fill"] or span.attributes["data-mdword-fill"])
  if color == "auto" and fill == "auto" then return nil end
  if FORMAT == "docx" then
    return pandoc.Span(span.content, pandoc.Attr("", {}, {["custom-style"] = "MdWordInk-" .. color .. "-" .. fill}))
  end
  if FORMAT ~= "html5" then return span.content end
  local styles = {}
  if color ~= "auto" then styles[#styles + 1] = "color:#" .. color end
  if fill ~= "auto" then styles[#styles + 1] = "background-color:#" .. fill end
  return pandoc.Span(span.content, pandoc.Attr("", {}, {
    ["mdword-color"] = color ~= "auto" and "#" .. color or nil,
    ["mdword-fill"] = fill ~= "auto" and "#" .. fill or nil,
    style = table.concat(styles, ";"),
  }))
end

local function format_table(table_block)
  local function update_rows(rows)
    for _, row in ipairs(rows) do
      for _, cell in ipairs(row.cells) do
        local attr = cell.attr.attributes
        local shade = color_code(attr["mdword-shade"] or attr["data-mdword-shade"])
        local border = (attr["mdword-border"] or attr["data-mdword-border"]) == "none"
        if (shade ~= "auto" or border) and FORMAT == "docx" then
          local value = "MdWordCell:" .. shade .. ":" .. (border and "none" or "default")
          local marker = pandoc.RawInline("openxml", '<w:r><w:rPr><w:rStyle w:val="MdWordCellMarker"/></w:rPr><w:t>' .. value .. '</w:t></w:r>')
          local first = cell.contents[1]
          if first and (first.t == "Plain" or first.t == "Para") then
            first.content:insert(1, marker)
            cell.contents[1] = first
          else
            cell.contents:insert(1, pandoc.Plain({marker}))
          end
        elseif FORMAT == "html5" then
          if shade ~= "auto" then attr["mdword-shade"] = "#" .. shade end
          if border then attr["mdword-border"] = "none" end
        end
      end
    end
  end
  update_rows(table_block.head.rows)
  for _, body in ipairs(table_block.bodies) do
    update_rows(body.head)
    update_rows(body.body)
  end
  update_rows(table_block.foot.rows)
  return table_block
end

local function format_block(block)
  for _, kind in ipairs(block.classes) do
    if alerts[kind] then
      local title = block.content[1]
      if not title or title.t ~= "Div" or not title.classes:includes("title") then
        local label = kind:sub(1, 1):upper() .. kind:sub(2)
        block.content:insert(1, pandoc.Div({pandoc.Para({pandoc.Strong({pandoc.Str(label)})})}, pandoc.Attr("", {"title"})))
      end
      if FORMAT == "docx" then
        return pandoc.Div(block.content, pandoc.Attr("", {}, {["custom-style"] = "MdWordAlert-" .. kind}))
      elseif FORMAT == "html5" then
        return pandoc.Div(block.content, pandoc.Attr("", {"mdword-callout", kind}))
      elseif FORMAT:match("^gfm") then
        return pandoc.Div(block.content, pandoc.Attr("", {kind}))
      end
    end
  end
  if block.classes:includes("mdword-page-break") then
    if FORMAT == "docx" then
      return pandoc.RawBlock("openxml", '<w:p><w:r><w:br w:type="page"/></w:r></w:p>')
    end
    if FORMAT ~= "html5" then return {} end
    return pandoc.Div({}, pandoc.Attr("", {"mdword-page-break"}))
  end
  if not block.classes:includes("mdword-paragraph") then return nil end
  local align = paragraph_option(block, "align")
  local spacing = paragraph_option(block, "spacing")
  local indent = paragraph_option(block, "indent")
  if FORMAT == "docx" then
    return pandoc.Div(block.content, pandoc.Attr("", {}, {["custom-style"] = paragraph_style(align, spacing, indent)}))
  end
  if FORMAT ~= "html5" then return block.content end
  return pandoc.Div(block.content, pandoc.Attr("", {"mdword-paragraph"}, {
    ["mdword-align"] = align,
    ["mdword-spacing"] = spacing,
    ["mdword-indent"] = indent,
  }))
end

local function format_figure(figure)
  local align = paragraph_option(figure, "align")
  if align == "default" then return nil end
  if FORMAT == "docx" then
    return figure:walk({Image = function(image)
      local width = image.attributes.width or ""
      local percent = tonumber(width:match("^(%d+)%%$"))
      if percent then
        image.attributes.width = string.format("%.3fin", 6.5 * math.max(10, math.min(100, percent)) / 100)
      end
      image.title = "MdWordFigure:" .. align
      return image
    end})
  end
  if FORMAT == "html5" then
    figure.attributes["mdword-align"] = align
    return figure
  end
end

local function add_contents(doc)
  if os.getenv("MDWORD_TOC") ~= "1" then return nil end
  local entries, used, serial = {}, {}, 0
  doc = doc:walk({
    Header = function(heading)
      local identifier = heading.identifier
      if identifier == "" or used[identifier] then
        repeat
          serial = serial + 1
          identifier = "mdword-section-" .. serial
        until not used[identifier]
        heading.identifier = identifier
      end
      used[identifier] = true
      if heading.level <= 3 then
        local words = pandoc.utils.stringify(heading.content)
        if words ~= "" then
          entries[#entries + 1] = { level = heading.level, words = words, id = identifier }
        end
      end
      return heading
    end
  })
  if #entries == 0 then return doc end
  local tree, stack = {}, {}
  for _, entry in ipairs(entries) do
    entry.children = {}
    while #stack > 0 and stack[#stack].level >= entry.level do table.remove(stack) end
    local group = #stack > 0 and stack[#stack].children or tree
    group[#group + 1] = entry
    stack[#stack + 1] = entry
  end
  local function make_list(nodes)
    local items = {}
    for _, node in ipairs(nodes) do
      local item = {pandoc.Plain({pandoc.Link(node.words, "#" .. node.id)})}
      if #node.children > 0 then item[#item + 1] = make_list(node.children) end
      items[#items + 1] = item
    end
    return pandoc.BulletList(items)
  end
  doc.blocks:insert(1, pandoc.Div({
    pandoc.Para({pandoc.Strong({pandoc.Str("Contents")})}),
    make_list(tree),
  }, pandoc.Attr("", {"mdword-contents"})))
  return doc
end

local function display_math(math)
  if math.mathtype ~= "DisplayMath" then return nil end
  local boxed = math.text:match("^%s*\\boxed%s*%b{}%s*$") ~= nil
  if FORMAT == "html5" then
    local formula = boxed and pandoc.Span({math}, pandoc.Attr("", {"mdword-math-box"})) or math
    return pandoc.Span({formula}, pandoc.Attr("", {"mdword-display-math"}))
  end
  if FORMAT == "docx" and boxed then
    local marker = pandoc.RawInline("openxml", '<w:r><w:rPr><w:rStyle w:val="MdWordBoxMarker"/></w:rPr><w:t>MdWordBox</w:t></w:r>')
    return {marker, math}
  end
end

return {
  {Link = Link, Image = Image, RawInline = RawInline, RawBlock = RawBlock},
  {Div = format_block, Figure = format_figure, Span = format_span, Table = format_table, Math = display_math},
  {Pandoc = add_contents},
}
