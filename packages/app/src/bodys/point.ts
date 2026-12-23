import {
    CurveMeshes,
    type I18nKeys,
    type IDocument,
    type IShape,
    ParameterShapeNode,
    property,
    type Result,
    serializable,
    serialize,
    type XYZ,
} from "@draftworks/core";

export interface PointOptions {
    document: IDocument;
    position: XYZ;
}

// 2D-compatible - a single vertex, always compatible with a 2D drafting build.
@serializable()
export class PointNode extends ParameterShapeNode {
    override display(): I18nKeys {
        return "body.point";
    }

    @serialize()
    @property("point.position")
    get position() {
        return this.getPrivateValue("position");
    }
    set position(pnt: XYZ) {
        this.setPropertyEmitShapeChanged("position", pnt);
    }

    constructor(options: PointOptions) {
        super({ document: options.document });
        this.setPrivateValue("position", options.position);
    }

    generateShape(): Result<IShape, string> {
        return shapeFactory.point(this.position);
    }

    // Drawn without the kernel until something needs the shape - see CurveMeshes.
    protected override displayMesh() {
        return CurveMeshes.point(this.position, this.kernelSubShape);
    }
}
