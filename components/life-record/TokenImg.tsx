"use client";

import React from "react";
import { useBlobRefUrl } from "@/lib/life-record/blobRef";

const TokenImg: React.FC<{ value?: string | null } & React.ImgHTMLAttributes<HTMLImageElement>> = ({ value, ...rest }) => {
    const src = useBlobRefUrl(value ?? undefined);
    return <img src={src} {...rest} />;
};

export default TokenImg;
