import type React from "react";
import { Text, type TextProps } from "ink";
import Gradient from "ink-gradient";

export const ThemedGradient: React.FC<TextProps> = ({ children, ...props }) => {
  const gradient = ["#ffc94d", "#f5a30b"]; // Colmena's honey, light to dark

  if (gradient && gradient.length >= 2) {
    return (
      <Gradient colors={gradient}>
        <Text {...props}>{children}</Text>
      </Gradient>
    );
  }

  if (gradient && gradient.length === 1) {
    return (
      <Text color={gradient[0]} {...props}>
        {children}
      </Text>
    );
  }

  // Fallback to accent color if no gradient
  return (
    <Text color="yellow" {...props}>
      {children}
    </Text>
  );
};
