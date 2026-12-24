import ts from 'typescript';

// The boundary check and the visual review must agree on which imports survive in the browser.
export function visitImports(
  source: ts.SourceFile,
  add: (specifier: string, typeOnly: boolean, sourceNode?: ts.Node) => void,
) {
  const record = (value: ts.Node | undefined, typeOnly: boolean) =>
    add(
      value && (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value))
        ? value.text
        : '<computed module>',
      typeOnly,
      value,
    );
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause,
        bindings = clause?.namedBindings;
      record(
        node.moduleSpecifier,
        !!clause?.isTypeOnly ||
          !!(
            clause &&
            !clause.name &&
            bindings &&
            ts.isNamedImports(bindings) &&
            bindings.elements.length &&
            bindings.elements.every((e) => e.isTypeOnly)
          ),
      );
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      record(
        node.moduleSpecifier,
        node.isTypeOnly ||
          !!(
            node.exportClause &&
            ts.isNamedExports(node.exportClause) &&
            node.exportClause.elements.length &&
            node.exportClause.elements.every((e) => e.isTypeOnly)
          ),
      );
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    ) {
      record(node.arguments[0], false);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      record(node.moduleReference.expression, node.isTypeOnly);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
      record(node.argument.literal, true);
    ts.forEachChild(node, visit);
  };
  visit(source);
}
