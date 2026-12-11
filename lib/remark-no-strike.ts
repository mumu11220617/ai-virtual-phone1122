/**
 * 关掉 GFM 的删除线解析：`~~文字~~` 不再渲染成 <del>。
 *
 * 为什么需要：聊天里「老公~~」「好呀~~」这种带尾音、带情绪的写法太常用，
 * 而 remark-gfm 会把两个半角波浪号当成删除线标记，整段文字被一条横线
 * 从中间划过去 —— 用户看到的就是「字被划掉了」。
 *
 * 做法：在 gfm 解析完之后，把 mdast 里的 delete 节点还原成纯文本
 * （补回两边的 ~~），波浪号原样显示。带格式的删除线（比如 ~~**粗**~~）
 * 保持原样不动，避免误伤真正的强调用法。
 */

type MdNode = {
  type?: string;
  value?: string;
  children?: MdNode[];
};

/** 只有整棵子树都是纯文本时才还原，避免把里面的强调/代码格式吃掉 */
function plainTextOnly(node: MdNode): string | null {
  if (!node.children || node.children.length === 0) return null;
  let out = "";
  for (const child of node.children) {
    if (child.type === "text") {
      out += child.value ?? "";
    } else if (child.type === "inlineCode") {
      out += "`" + (child.value ?? "") + "`";
    } else {
      return null;
    }
  }
  return out;
}

export default function remarkNoStrike() {
  return (tree: MdNode) => {
    const walk = (node: MdNode) => {
      if (!node.children) return;
      node.children = node.children.map(child => {
        if (child.type === "delete") {
          const text = plainTextOnly(child);
          if (text !== null) {
            return { type: "text", value: `~~${text}~~` };
          }
          return child;
        }
        walk(child);
        return child;
      });
    };
    walk(tree);
  };
}
