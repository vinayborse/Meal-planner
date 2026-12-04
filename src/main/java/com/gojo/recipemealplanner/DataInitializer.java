package com.gojo.recipemealplanner;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.gojo.recipemealplanner.model.Recipe;
import com.gojo.recipemealplanner.repository.RecipeRepository;
import org.springframework.boot.CommandLineRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;

import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

@Configuration
public class DataInitializer {

    @Bean
    CommandLineRunner initDatabase(RecipeRepository recipeRepository, ObjectMapper objectMapper, JdbcTemplate jdbcTemplate) {
        return args -> {
            // Ensure legacy H2 schemas created with email NOT NULL allow phone-only registration
            try {
                jdbcTemplate.execute("ALTER TABLE users ALTER COLUMN email SET NULL");
            } catch (Exception ignored) {
            }
            List<Recipe> existingStarters = recipeRepository.findByUserIdIsNull();
            try {
                ClassPathResource resource = new ClassPathResource("recipes.json");
                try (InputStream is = resource.getInputStream()) {
                    List<Recipe> recipes = objectMapper.readValue(is, new TypeReference<List<Recipe>>() {});
                    if (existingStarters.size() < 200) {
                        if (!existingStarters.isEmpty()) {
                            recipeRepository.deleteAll(existingStarters);
                        }
                        recipes.forEach(recipe -> recipe.setUser(null));
                        recipeRepository.saveAll(recipes);
                        System.out.println("Recipes updated with 200+ items in English & Hindi! Count: " + recipes.size());
                    } else {
                        Map<String, Recipe> starterByName = new HashMap<>();
                        for (Recipe r : recipes) {
                            if (r.getName() != null) {
                                starterByName.put(r.getName(), r);
                            }
                        }
                        List<Recipe> toUpdate = new ArrayList<>();
                        for (Recipe existing : existingStarters) {
                            Recipe latest = starterByName.get(existing.getName());
                            if (latest == null) continue;
                            boolean changed = false;
                            if (latest.getImageUrl() != null && !latest.getImageUrl().equals(existing.getImageUrl())) {
                                existing.setImageUrl(latest.getImageUrl());
                                changed = true;
                            }
                            if (!java.util.Objects.equals(latest.getServings(), existing.getServings())) {
                                existing.setServings(latest.getServings());
                                changed = true;
                            }
                            if (changed) {
                                toUpdate.add(existing);
                            }
                        }
                        if (!toUpdate.isEmpty()) {
                            recipeRepository.saveAll(toUpdate);
                            System.out.println("Synced recipe metadata for " + toUpdate.size() + " starter recipes.");
                        }
                    }
                }
            } catch (Exception e) {
                System.err.println("Could not load recipes from recipes.json: " + e.getMessage());
                e.printStackTrace();
            }
        };
    }
}
